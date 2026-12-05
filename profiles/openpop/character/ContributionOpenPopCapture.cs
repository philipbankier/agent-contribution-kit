#if UNITY_EDITOR && UNITY_6000_0_OR_NEWER
using System;
using System.Collections;
using System.Collections.Generic;
using System.IO;
using System.Security.Cryptography;
using Ashfall.Integration.Playable.Appearance;
using Ashfall.Integration.Playable.UI;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.Rendering;
using UnityEngine.Rendering.Universal;

namespace Contribution {
  [Serializable] public sealed class CaptureView { public string id; public float[] position,target; }
  [Serializable] public sealed class CaptureRecipe {
    public int schema_version,width,height,warmup_frames,source_index; public string id,target_id;
    public float fov,near,far,sun_intensity; public float[] ambient,background,sun_rotation; public CaptureView[] views;
  }
  [Serializable] public sealed class CaptureImage { public string view,path,sha256; public int width,height; }
  [Serializable] public sealed class CaptureSource { public string path,sha256; }
  [Serializable] public sealed class CaptureMaterial { public string baseColor,normal,metallicMap,occlusion,emission,cutoutMask; }
  [Serializable] public sealed class CaptureManifest { public CaptureMaterial[] materials; }
  [Serializable] public sealed class CaptureReceipt {
    public int schema_version=1,source_index;public string recipe_sha256,target_id,source_manifest_sha256,source_mesh_sha256,harness_sha256,unity_version,color_space,build_target,renderer,graphics_api,error="";
    public bool native_executed,success,preview_loaded,remote_loaded,gloves_loaded,quest_verified=false,menu_selection_verified=false;
    public List<CaptureImage> images=new List<CaptureImage>();public List<string> runtime_errors=new List<string>();public List<string> editor_errors=new List<string>();public List<CaptureSource> source_files=new List<CaptureSource>();
  }
  [InitializeOnLoad] public static class OpenPopCapture {
    const string Active="Contribution.OpenPopCapture.Active",RecipeKey="Contribution.OpenPopCapture.Recipe",OutputKey="Contribution.OpenPopCapture.Output";
    public static readonly List<string> Errors=new List<string>(),EditorErrors=new List<string>();
    static void LogError(string message,string stack,LogType type){if(type!=LogType.Error&&type!=LogType.Exception&&type!=LogType.Assert)return;var sink=stack.Contains("UnityEditor.Search.SearchDatabase")&&stack.Contains("UnityEditor.Search.SearchInit.IndexationOnStartup")&&!stack.Contains("Assets/")?EditorErrors:Errors;if(sink.Count<64)sink.Add(message.Length>1000?message.Substring(0,1000):message);}
    static OpenPopCapture(){EditorApplication.playModeStateChanged+=Changed;}
    static string Arg(string name){var a=Environment.GetCommandLineArgs();for(int i=0;i<a.Length-1;i++)if(a[i]==name)return a[i+1];throw new ArgumentException("Missing "+name);}
    public static string Hash(string path){using(var h=SHA256.Create())using(var f=File.OpenRead(path))return BitConverter.ToString(h.ComputeHash(f)).Replace("-","").ToLowerInvariant();}
    public static void Run(){
      try{
        if(EditorApplication.isPlayingOrWillChangePlaymode)throw new InvalidOperationException("Capture requires a fresh isolated editor process.");
        string recipe=Path.GetFullPath(Arg("-contributeCaptureRecipe")),output=Path.GetFullPath(Arg("-contributeCaptureOutput"));
        if(!File.Exists(recipe)||Directory.Exists(output)||File.Exists(output))throw new IOException("Recipe must exist and capture output must be new.");
        var parsed=JsonUtility.FromJson<CaptureRecipe>(File.ReadAllText(recipe));
        if(parsed==null||parsed.schema_version!=1||parsed.width<64||parsed.width>4096||parsed.height<64||parsed.height>4096||parsed.warmup_frames<1||parsed.warmup_frames>60||parsed.views==null||parsed.views.Length!=5||parsed.source_index<0||parsed.source_index>23)throw new IOException("Invalid capture recipe.");
        Errors.Clear();EditorErrors.Clear();Application.logMessageReceived+=LogError;
        foreach(var asset in AssetDatabase.LoadAllAssetsAtPath("Assets/XR/XRGeneralSettingsPerBuildTarget.asset")){var xr=asset as UnityEngine.XR.Management.XRGeneralSettings;if(xr!=null)xr.InitManagerOnStart=false;}
        Directory.CreateDirectory(output);EditorSceneManager.NewScene(NewSceneSetup.EmptyScene,NewSceneMode.Single);
        SessionState.SetString(RecipeKey,recipe);SessionState.SetString(OutputKey,output);SessionState.SetBool(Active,true);
        EditorApplication.EnterPlaymode();
      }catch(Exception e){Debug.LogException(e);EditorApplication.Exit(2);}
    }
    static void Changed(PlayModeStateChange state){
      if(state!=PlayModeStateChange.EnteredPlayMode||!SessionState.GetBool(Active,false))return;
      SessionState.SetBool(Active,false);
      try{
        var runner=new GameObject("Contribution isolated capture runner").AddComponent<OpenPopCaptureRunner>();
        runner.Begin(SessionState.GetString(RecipeKey,""),SessionState.GetString(OutputKey,""));
      }catch(Exception e){Debug.LogException(e);EditorApplication.Exit(2);}
    }
  }
  public sealed class OpenPopCaptureRunner:MonoBehaviour {
    string output;CaptureRecipe recipe;CaptureReceipt receipt;Camera camera;R23AppearancePreview preview;R23PlayerAppearance remote;float deadline;
    readonly Stack<IEnumerator> jobs=new Stack<IEnumerator>();
    public void Begin(string input,string destination){
      output=destination;recipe=JsonUtility.FromJson<CaptureRecipe>(File.ReadAllText(input));
      string assets=Path.Combine(Application.streamingAssetsPath,"PlayableR23/Appearance");
      receipt=new CaptureReceipt{target_id=recipe.target_id,source_index=recipe.source_index,recipe_sha256=OpenPopCapture.Hash(input),source_manifest_sha256=OpenPopCapture.Hash(Path.Combine(assets,recipe.target_id+".json")),source_mesh_sha256=OpenPopCapture.Hash(Path.Combine(assets,recipe.target_id+".meshbin")),harness_sha256=OpenPopCapture.Hash(Path.Combine(Application.dataPath,"ContributionCapture/ContributionOpenPopCapture.cs")),unity_version=Application.unityVersion,color_space=QualitySettings.activeColorSpace.ToString(),build_target=EditorUserBuildSettings.activeBuildTarget.ToString(),renderer=SystemInfo.graphicsDeviceName,graphics_api=SystemInfo.graphicsDeviceType.ToString()};
      var sourceNames=new SortedSet<string>{recipe.target_id+".json",recipe.target_id+".meshbin"};
      var manifest=JsonUtility.FromJson<CaptureManifest>(File.ReadAllText(Path.Combine(assets,recipe.target_id+".json")));
      foreach(var material in manifest.materials)foreach(string name in new[]{material.baseColor,material.normal,material.metallicMap,material.occlusion,material.emission,material.cutoutMask})if(!String.IsNullOrEmpty(name)){Need(Path.GetFileName(name)==name&&!name.Contains(".."),"Unsafe character texture reference.");sourceNames.Add(name);}
      foreach(string name in sourceNames)receipt.source_files.Add(new CaptureSource{path=name,sha256=OpenPopCapture.Hash(Path.Combine(assets,name))});
      deadline=Time.realtimeSinceStartup+150;jobs.Push(Capture());StartCoroutine(Pump());
    }
    IEnumerator Pump(){
      while(jobs.Count>0){
        object next=null;bool moved=false;Exception failure=null;
        try{Need(Time.realtimeSinceStartup<deadline,"Capture exceeded 150 seconds.");moved=jobs.Peek().MoveNext();if(moved)next=jobs.Peek().Current;}catch(Exception e){failure=e;}
        if(failure!=null){Finish(failure);yield break;}
        if(!moved){(jobs.Pop() as IDisposable)?.Dispose();continue;}
        var nested=next as IEnumerator;if(nested!=null){jobs.Push(nested);continue;}yield return next;
      }
      Finish(null);
    }
    static void Need(bool condition,string reason){if(!condition)throw new InvalidOperationException(reason);}
    static Vector3 V(float[] a){Need(a!=null&&a.Length==3,"Recipe vector must contain three values.");foreach(float n in a)Need(!Single.IsNaN(n)&&!Single.IsInfinity(n),"Recipe vector must be finite.");return new Vector3(a[0],a[1],a[2]);}
    static Transform Pose(string name,Vector3 position){var p=new GameObject(name).transform;p.position=position;return p;}
    IEnumerator Capture(){
      Need(!UnityEngine.XR.XRSettings.isDeviceActive,"Capture uses preview poses, never a live headset.");
      RenderSettings.ambientMode=AmbientMode.Flat;Vector3 a=V(recipe.ambient);RenderSettings.ambientLight=new Color(a.x,a.y,a.z);RenderSettings.ambientIntensity=1;RenderSettings.reflectionIntensity=0;RenderSettings.fog=false;RenderSettings.skybox=null;
      var sun=new GameObject("Contribution fixed key light").AddComponent<Light>();sun.type=LightType.Directional;sun.intensity=recipe.sun_intensity;sun.shadows=LightShadows.None;sun.transform.rotation=Quaternion.Euler(V(recipe.sun_rotation));
      var anchor=Pose("Contribution unit-scale avatar anchor",Vector3.zero);var viewer=Pose("Contribution fixed preview viewer",new Vector3(0,1.68f,4));
      preview=new GameObject("Contribution native preview").AddComponent<R23AppearancePreview>();preview.Initialize(viewer);preview.SetWorldAnchor(anchor);preview.RotationMultiplier=0;Need(preview.Show(recipe.target_id),"Production preview rejected the selected style.");
      while(preview.Loading||!preview.Ready){Need(preview.Failure==null,"Production preview failed: "+preview.Failure);yield return null;}
      var presentation=preview.InspectPresentation();Need(presentation!=null&&presentation.ProfileId==recipe.target_id&&presentation.SourceIndex==recipe.source_index&&presentation.HeadVisible&&presentation.VisibleRenderers>0,"Native committed preview identity or visibility mismatch.");
      receipt.preview_loaded=true;
      var gloves=new List<Renderer>();foreach(var renderer in FindObjectsByType<Renderer>())if(renderer.name.Contains("Source Grip5 neutral"))gloves.Add(renderer);
      Need(gloves.Count>=2,"Native preview gloves were not loaded.");foreach(var glove in gloves)Need(glove.enabled&&glove.sharedMaterial!=null,"Native glove material was not committed.");receipt.gloves_loaded=true;
      // Exercise the production remote appearance loader separately; this does not claim network replication.
      var rr=Pose("Contribution remote load root",new Vector3(100,0,0));var rh=Pose("Contribution remote head",new Vector3(100,1.68f,0));var rl=Pose("Contribution remote left",new Vector3(99.75f,.94f,0));var rt=Pose("Contribution remote right",new Vector3(100.25f,.94f,0));
      remote=new GameObject("Contribution remote asset owner").AddComponent<R23PlayerAppearance>();remote.InitializeRemote(rr,rh,rl,rt,recipe.target_id);
      while(remote.Loading||!remote.Ready){Need(remote.Failure==null,"Remote appearance load failed: "+remote.Failure);yield return null;}
      Need(remote.SelectedStyleId==recipe.target_id,"Remote loader silently fell back to another style.");receipt.remote_loaded=true;
      camera=new GameObject("Contribution matched camera").AddComponent<Camera>();camera.enabled=false;camera.fieldOfView=recipe.fov;camera.nearClipPlane=recipe.near;camera.farClipPlane=recipe.far;camera.aspect=(float)recipe.width/recipe.height;camera.allowHDR=false;camera.allowMSAA=false;camera.clearFlags=CameraClearFlags.SolidColor;Vector3 bg=V(recipe.background);camera.backgroundColor=new Color(bg.x,bg.y,bg.z);camera.GetUniversalAdditionalCameraData().renderPostProcessing=false;
      foreach(var shot in recipe.views){
        Need(System.Text.RegularExpressions.Regex.IsMatch(shot.id,"^[a-z][a-z0-9-]{0,30}$"),"Unsafe view name.");camera.transform.position=V(shot.position);camera.transform.LookAt(V(shot.target),Vector3.up);
        for(int i=0;i<5;i++)yield return null;
        string name=shot.id+".png",path=Path.Combine(output,name);Need(!File.Exists(path),"Refusing to overwrite a capture.");
        var texture=RenderTexture.GetTemporary(recipe.width,recipe.height,24,RenderTextureFormat.ARGB32);Texture2D pixels=null;var previous=RenderTexture.active;
        try{camera.targetTexture=texture;for(int i=0;i<recipe.warmup_frames;i++){camera.Render();receipt.native_executed=true;yield return null;}RenderTexture.active=texture;pixels=new Texture2D(recipe.width,recipe.height,TextureFormat.RGB24,false);pixels.ReadPixels(new Rect(0,0,recipe.width,recipe.height),0,0);pixels.Apply();File.WriteAllBytes(path,pixels.EncodeToPNG());}
        finally{camera.targetTexture=null;RenderTexture.active=previous;RenderTexture.ReleaseTemporary(texture);if(pixels!=null)Destroy(pixels);}
        receipt.images.Add(new CaptureImage{view=shot.id,path=name,sha256=OpenPopCapture.Hash(path),width=recipe.width,height=recipe.height});
      }
      receipt.native_executed=true;
    }
    void Finish(Exception error){
      receipt.runtime_errors.AddRange(OpenPopCapture.Errors);receipt.editor_errors.AddRange(OpenPopCapture.EditorErrors);receipt.success=error==null&&receipt.images.Count==recipe.views.Length&&receipt.runtime_errors.Count==0;receipt.error=error==null?"":error.Message;
      File.WriteAllText(Path.Combine(output,"capture-receipt.json"),JsonUtility.ToJson(receipt,true));
      if(error!=null)Debug.LogException(error);EditorApplication.Exit(receipt.success?0:2);
    }
  }
}
#endif
