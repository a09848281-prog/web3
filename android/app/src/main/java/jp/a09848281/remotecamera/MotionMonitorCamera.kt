package jp.a09848281.remotecamera

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.graphics.ImageFormat
import android.hardware.camera2.CameraCaptureSession
import android.hardware.camera2.CameraCharacteristics
import android.hardware.camera2.CameraDevice
import android.hardware.camera2.CameraManager
import android.hardware.camera2.CaptureRequest
import android.media.Image
import android.media.ImageReader
import android.os.Handler
import android.os.HandlerThread
import android.util.Log
import android.view.Surface
import androidx.core.content.ContextCompat
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** Local-only low-resolution motion sampling while the foreground monitor is idle. */
class MotionMonitorCamera(
    private val context: Context,
    private val onMotionDetected: () -> Unit
) {
    companion object {
        private const val TAG="RemoteCameraMotion"
        private const val SAMPLE_INTERVAL_MS=900L
        private const val MOTION_COOLDOWN_MS=20_000L
        private const val SAMPLE_COLUMNS=32
        private const val SAMPLE_ROWS=18
    }
    private val running=AtomicBoolean(false)
    @Volatile private var thread:HandlerThread?=null
    @Volatile private var handler:Handler?=null
    @Volatile private var camera:CameraDevice?=null
    @Volatile private var session:CameraCaptureSession?=null
    @Volatile private var reader:ImageReader?=null
    private var previous:ByteArray?=null
    private var lastSampleAt=0L
    private var lastMotionAt=0L
    val isRunning:Boolean get()=running.get()

    fun start(){
        if(!running.compareAndSet(false,true))return
        try{
            if(thread?.isAlive!=true){
                val next=HandlerThread("RemoteCameraMotion").apply{start()}
                thread=next;handler=Handler(next.looper)
            }
            handler?.post{openCamera()}?:error("動体検知スレッドを開始できません。")
        }catch(error:Exception){running.set(false);Log.w(TAG,"Unable to start motion camera",error)}
    }

    fun stop(){
        if(!running.getAndSet(false))return
        val current=handler?:run{closeResources();return}
        val latch=CountDownLatch(1)
        current.post{closeResources();previous=null;lastSampleAt=0L;latch.countDown()}
        try{latch.await(1500L,TimeUnit.MILLISECONDS)}
        catch(_:InterruptedException){Thread.currentThread().interrupt()}
    }

    fun release(){
        stop()
        val current=thread
        thread=null;handler=null
        try{current?.quitSafely();current?.join(1000L)}
        catch(_:InterruptedException){Thread.currentThread().interrupt()}
    }

    private fun openCamera(){
        if(!running.get())return
        if(ContextCompat.checkSelfPermission(context,Manifest.permission.CAMERA)!=PackageManager.PERMISSION_GRANTED){
            fail("CAMERA permission denied",null);return
        }
        try{
            val manager=context.getSystemService(Context.CAMERA_SERVICE) as CameraManager
            val id=manager.cameraIdList.firstOrNull{cameraId->
                manager.getCameraCharacteristics(cameraId).get(CameraCharacteristics.LENS_FACING)==CameraCharacteristics.LENS_FACING_BACK
            }?:manager.cameraIdList.firstOrNull()?:error("利用できるカメラがありません。")
            val map=manager.getCameraCharacteristics(id).get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP)
                ?:error("カメラ出力の形式を取得できません。")
            val sizes=map.getOutputSizes(ImageFormat.YUV_420_888)?.toList().orEmpty()
            val size=sizes.filter{it.width<=640&&it.height<=480}
                .minByOrNull{kotlin.math.abs(it.width*it.height-320*240)}
                ?:sizes.minByOrNull{it.width*it.height}
                ?:error("動体検知用の映像形式がありません。")
            val imageReader=ImageReader.newInstance(size.width,size.height,ImageFormat.YUV_420_888,2)
            reader=imageReader
            imageReader.setOnImageAvailableListener({source->
                val image=try{source.acquireLatestImage()}catch(_:Exception){null}
                if(image!=null){
                    try{if(running.get())analyze(image)}
                    catch(error:Exception){Log.w(TAG,"Motion analysis failed",error)}
                    finally{image.close()}
                }
            },handler)
            manager.openCamera(id,object:CameraDevice.StateCallback(){
                override fun onOpened(device:CameraDevice){
                    if(!running.get()){device.close();return}
                    camera=device;createSession(device,imageReader.surface)
                }
                override fun onDisconnected(device:CameraDevice){
                    device.close();if(camera===device)camera=null;fail("Camera disconnected",null)
                }
                override fun onError(device:CameraDevice,errorCode:Int){
                    device.close();if(camera===device)camera=null;fail("Camera2 error: $errorCode",null)
                }
            },handler)
        }catch(error:Exception){fail("Camera2 initialization failed",error)}
    }

    private fun createSession(device:CameraDevice,surface:Surface){
        if(!running.get()){device.close();return}
        try{
            val request=device.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW).apply{
                addTarget(surface)
                set(CaptureRequest.CONTROL_MODE,CaptureRequest.CONTROL_MODE_AUTO)
                set(CaptureRequest.CONTROL_AE_MODE,CaptureRequest.CONTROL_AE_MODE_ON)
            }
            device.createCaptureSession(listOf(surface),object:CameraCaptureSession.StateCallback(){
                override fun onConfigured(configured:CameraCaptureSession){
                    if(!running.get()){configured.close();device.close();return}
                    session=configured
                    try{configured.setRepeatingRequest(request.build(),null,handler)}
                    catch(error:Exception){fail("Motion capture request failed",error)}
                }
                override fun onConfigureFailed(failed:CameraCaptureSession){failed.close();fail("Motion capture session failed",null)}
            },handler)
        }catch(error:Exception){fail("Motion session creation failed",error)}
    }

    private fun analyze(image:Image){
        val now=System.currentTimeMillis()
        if(now-lastSampleAt<SAMPLE_INTERVAL_MS)return
        lastSampleAt=now
        val plane=image.planes.firstOrNull()?:return
        val buffer=plane.buffer.duplicate()
        val base=buffer.position();val limit=buffer.limit()
        val rowStride=plane.rowStride;val pixelStride=plane.pixelStride
        if(image.width<SAMPLE_COLUMNS||image.height<SAMPLE_ROWS||rowStride<=0||pixelStride<=0)return
        val sample=ByteArray(SAMPLE_COLUMNS*SAMPLE_ROWS)
        var index=0
        for(row in 0 until SAMPLE_ROWS){
            val y=((row+1)*image.height/(SAMPLE_ROWS+1)).coerceIn(0,image.height-1)
            for(column in 0 until SAMPLE_COLUMNS){
                val x=((column+1)*image.width/(SAMPLE_COLUMNS+1)).coerceIn(0,image.width-1)
                val offset=base+y*rowStride+x*pixelStride
                sample[index++]=if(offset in base until limit)buffer.get(offset) else 0
            }
        }
        val old=previous
        var changed=0
        if(old!=null&&old.size==sample.size){
            for(i in sample.indices){
                val delta=kotlin.math.abs((sample[i].toInt() and 0xff)-(old[i].toInt() and 0xff))
                if(delta>=25)changed++
            }
        }
        previous=sample
        if(changed>=(sample.size*0.34).toInt()&&now-lastMotionAt>=MOTION_COOLDOWN_MS){
            lastMotionAt=now
            try{onMotionDetected()}catch(error:Exception){Log.w(TAG,"Motion callback failed",error)}
        }
    }

    private fun fail(message:String,error:Exception?){
        running.set(false);closeResources()
        if(error!=null)Log.w(TAG,message,error) else Log.w(TAG,message)
    }

    private fun closeResources(){
        try{session?.stopRepeating()}catch(_:Exception){}
        try{session?.abortCaptures()}catch(_:Exception){}
        try{session?.close()}catch(_:Exception){}
        session=null
        try{camera?.close()}catch(_:Exception){}
        camera=null
        try{reader?.setOnImageAvailableListener(null,null)}catch(_:Exception){}
        try{reader?.close()}catch(_:Exception){}
        reader=null
    }
}
