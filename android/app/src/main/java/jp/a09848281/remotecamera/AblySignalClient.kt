package jp.a09848281.remotecamera

import android.util.Log
import io.ably.pubsub.device.PubSubDevice
import io.ably.pubsub.http.Auth
import io.ably.pubsub.realtime.Channel
import io.ably.pubsub.realtime.ChannelBase
import io.ably.pubsub.realtime.ConnectionState
import io.ably.pubsub.realtime.ConnectionStateListener
import io.ably.pubsub.realtime.PubSubRealtimeClient
import io.ably.pubsub.types.Message
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Ably Pub/Sub signalling transport for an Android camera.
 *
 * Android subscribes only to the shared device inbox. Every paired browser
 * receives a separate response channel, so browsers cannot read each other's
 * SDP answers or ICE candidates.
 */
class AblySignalClient(
    private val api: ApiClient,
    private val deviceId: String,
    private val deviceSecret: String,
    private val onMessage: (JSONObject) -> Unit,
    private val onState: (String) -> Unit
) {
    companion object {
        private const val TAG = "RemoteCameraAbly"
        private const val PROTOCOL_VERSION = 3
        private const val SIGNAL_TTL_MS = 30_000L
    }

    private val closed = AtomicBoolean(false)
    @Volatile private var realtime: PubSubRealtimeClient? = null
    @Volatile private var inputChannel: Channel? = null
    @Volatile private var listener: ChannelBase.MessageListener? = null
    @Volatile private var terminalFailure = false
    @Volatile private var statusChannel: Channel? = null
    private val outputChannels = ConcurrentHashMap<String, Channel>()

    @Synchronized
    fun connect() {
        if (closed.get()) throw IllegalStateException("AblySignalClient is already closed")
        if (realtime != null) return

        val client = PubSubDevice.clientBuilder()
            .authCallback(Auth.TokenCallback { _ ->
                val response = api.call(
                    "ably_token",
                    JSONObject()
                        .put("role", "camera")
                        .put("deviceId", deviceId)
                        .put("deviceSecret", deviceSecret)
                )
                response.getString("token")
            })
            .autoConnect(false)
            .build()

        realtime = client
        terminalFailure = false
        client.connection.on(ConnectionStateListener { change ->
            terminalFailure = change.current == ConnectionState.failed
            when (change.current) {
                ConnectionState.connected -> onState("Ably接続済み")
                ConnectionState.failed -> onState("Ably接続失敗：認証情報または権限を確認してください")
                ConnectionState.disconnected, ConnectionState.suspended -> onState("Ably再接続中")
                else -> Unit
            }
        })
        val channelName = "camera:$deviceId:from-controller"
        val inbox = client.channels.get(channelName)
            ?: throw IllegalStateException("Ablyチャンネルを作成できません。")
        inputChannel = inbox
        statusChannel = client.channels.get("camera:$deviceId:status")
            ?: throw IllegalStateException("Ably端末状態チャンネルを作成できません。")

        val messageListener = ChannelBase.MessageListener { message: Message ->
            try {
                val raw = message.data ?: return@MessageListener
                val json = when (raw) {
                    is JSONObject -> raw
                    else -> JSONObject(raw.toString())
                }
                json.put("_ablyClientId", message.clientId ?: "")
                onMessage(json)
            } catch (error: Exception) {
                Log.w(TAG, "Ignoring invalid signalling message", error)
            }
        }
        listener = messageListener

        try {
            client.connect()
            inbox.subscribe("signal", messageListener)
            onState("Ably接続を開始しました")
        } catch (error: Exception) {
            try { inbox.unsubscribe("signal", messageListener) } catch (_: Exception) {}
            inputChannel = null
            listener = null
            realtime = null
            terminalFailure = false
            try { client.close() } catch (closeError: Exception) {
                Log.w(TAG, "Failed to close partially initialized Ably client", closeError)
            }
            throw error
        }
    }

    fun isTerminalFailure(): Boolean = terminalFailure

    /** Publish a short-lived online heartbeat to paired viewers. */
    fun publishDeviceStatus(online: Boolean) {
        if (closed.get()) return
        val channel = statusChannel ?: throw IllegalStateException("Ably端末状態チャンネルがありません。")
        val now = System.currentTimeMillis()
        val envelope = JSONObject()
            .put("protocolVersion", PROTOCOL_VERSION)
            .put("messageId", UUID.randomUUID().toString())
            .put("messageType", "device_status")
            .put("deviceId", deviceId)
            .put("sessionId", "device-status")
            .put("senderId", "camera-$deviceId")
            .put("timestamp", now)
            .put("expiresAt", now + SIGNAL_TTL_MS)
            .put("payload", JSONObject().put("online", online))
        channel.publish("status", envelope.toString())
    }

    fun publish(responseChannel: String, sessionId: String, messageType: String, payload: JSONObject) {
        if (closed.get()) throw IllegalStateException("Ably signalling is closed")
        require(responseChannel.startsWith("camera:$deviceId:to-controller:")) {
            "応答チャンネルがこのAndroid端末のものではありません。"
        }
        val controllerId = responseChannel.removePrefix("camera:$deviceId:to-controller:")
        require(controllerId.matches(Regex("[A-Za-z0-9-]{20,64}"))) {
            "応答チャンネルIDが正しくありません。"
        }
        val client = realtime ?: throw IllegalStateException("Ably client is not connected")
        val channel = outputChannels.computeIfAbsent(responseChannel) {
            client.channels.get(responseChannel)
                ?: throw IllegalStateException("Ably応答チャンネルを作成できません。")
        }
        val now = System.currentTimeMillis()
        val envelope = JSONObject()
            .put("protocolVersion", PROTOCOL_VERSION)
            .put("messageId", UUID.randomUUID().toString())
            .put("messageType", messageType)
            .put("deviceId", deviceId)
            .put("sessionId", sessionId)
            .put("senderId", "camera-$deviceId")
            .put("timestamp", now)
            .put("expiresAt", now + SIGNAL_TTL_MS)
            .put("payload", payload)
        channel.publish("signal", envelope.toString())
    }

    @Synchronized
    fun close() {
        if (closed.get()) return
        try {
            publishDeviceStatus(false)
        } catch (error: Exception) {
            Log.d(TAG, "Could not publish offline status while closing", error)
        }
        if (!closed.compareAndSet(false, true)) return
        try {
            val inbox = inputChannel
            val messageListener = listener
            if (inbox != null && messageListener != null) {
                inbox.unsubscribe("signal", messageListener)
            }
        } catch (error: Exception) {
            Log.w(TAG, "Ably subscription cleanup failed", error)
        }
        outputChannels.clear()
        inputChannel = null
        listener = null
        statusChannel = null
        try { realtime?.close() } catch (error: Exception) {
            Log.w(TAG, "Ably client cleanup failed", error)
        }
        realtime = null
        terminalFailure = false
        onState("Ably切断")
    }
}
