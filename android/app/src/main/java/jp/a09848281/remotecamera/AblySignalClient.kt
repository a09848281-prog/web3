package jp.a09848281.remotecamera

import android.util.Log
import io.ably.pubsub.device.PubSubDevice
import io.ably.pubsub.http.Auth
import io.ably.pubsub.realtime.Channel
import io.ably.pubsub.realtime.ChannelBase
import io.ably.pubsub.realtime.PubSubRealtimeClient
import io.ably.pubsub.types.Message
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.atomic.AtomicBoolean

/**
 * Ably Pub/Sub signalling transport for the Android camera device.
 *
 * The API key never leaves GAS. The Ably device SDK receives a short-lived,
 * per-device capability token through the Auth.TokenCallback.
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
    @Volatile private var channel: Channel? = null
    @Volatile private var listener: ChannelBase.MessageListener? = null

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
        client.connection.on(io.ably.pubsub.realtime.ConnectionEvent.connected) {
            onState("Ably接続済み")
        }
        client.connection.on(io.ably.pubsub.realtime.ConnectionEvent.failed) {
            onState("Ably接続失敗")
        }

        val channelName = "camera:$deviceId:signal"
        val signalChannel = client.channels.get(channelName)
            ?: throw IllegalStateException("Ablyチャンネルを作成できません。")
        channel = signalChannel

        val messageListener = ChannelBase.MessageListener { message: Message ->
            try {
                val raw = message.data ?: return@MessageListener
                val json = when (raw) {
                    is JSONObject -> raw
                    else -> JSONObject(raw.toString())
                }
                onMessage(json)
            } catch (error: Exception) {
                Log.w(TAG, "Ignoring invalid signalling message", error)
            }
        }
        listener = messageListener
        signalChannel.subscribe("signal", messageListener)
        client.connect()
        onState("Ably接続中")
    }

    fun publish(sessionId: String, messageType: String, payload: JSONObject) {
        if (closed.get()) throw IllegalStateException("Ably signalling is closed")
        val signalChannel = channel ?: throw IllegalStateException("Ably channel is not connected")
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
        signalChannel.publish("signal", envelope.toString())
    }

    @Synchronized
    fun close() {
        if (!closed.compareAndSet(false, true)) return
        try {
            val signalChannel = channel
            val messageListener = listener
            if (signalChannel != null) {
                if (messageListener != null) signalChannel.unsubscribe("signal", messageListener)
                try { signalChannel.detach() } catch (_: Exception) {}
            }
        } catch (error: Exception) {
            Log.w(TAG, "Ably channel cleanup failed", error)
        }
        channel = null
        listener = null
        try { realtime?.close() } catch (error: Exception) {
            Log.w(TAG, "Ably client cleanup failed", error)
        }
        realtime = null
        onState("Ably切断")
    }
}
