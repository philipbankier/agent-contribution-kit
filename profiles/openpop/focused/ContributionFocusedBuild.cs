#if UNITY_EDITOR && UNITY_6000_0_OR_NEWER
using System;
using System.IO;
using System.Diagnostics;
using UnityEditor;
using UnityEngine;
namespace Contribution.Focused
{
    public sealed class ContributionFocusedBuild:UnityEditor.Android.IPostGenerateGradleAndroidProject
    {
        public int callbackOrder{get{return 2000;}}
        static string Argument(string name){var args=Environment.GetCommandLineArgs();for(int i=0;i+1<args.Length;i++)if(args[i]==name)return args[i+1];return null;}
        static string Quote(string value){return "\""+value.Replace("\\","\\\\").Replace("\"","\\\"")+"\"";}
        public void OnPostGenerateGradleAndroidProject(string path)
        {
            string output=Argument("-ashfallQuestBuild");
            if(String.IsNullOrEmpty(output)||Argument("-contributionFocusedApk")!="true")throw new InvalidOperationException("Focused condition requires explicit -contributionFocusedApk true");
            string id=PlayerSettings.GetApplicationIdentifier(UnityEditor.Build.NamedBuildTarget.Android);
            if(!id.StartsWith("org.alingold.openpop.trial.",StringComparison.Ordinal))throw new InvalidOperationException("A separate trial package identity is required");
            string project=Directory.GetParent(Application.dataPath).FullName;
            string script=Path.GetFullPath(Path.Combine(project,"../tools/contribution_focus.py"));
            var start=new ProcessStartInfo("python3",Quote(script)+" stage --assets "+Quote(Path.Combine(Path.GetFullPath(path),"src/main/assets/PlayableR23"))+" --selection "+Quote(Path.Combine(Application.dataPath,"Resources/ContributionFocusedMaps.json"))+" --receipt "+Quote(output+".focused-content.json")){UseShellExecute=false,RedirectStandardOutput=true,RedirectStandardError=true,CreateNoWindow=true};
            using(var child=Process.Start(start)){var stdout=child.StandardOutput.ReadToEndAsync();var stderr=child.StandardError.ReadToEndAsync();if(!child.WaitForExit(300000)){child.Kill();throw new InvalidOperationException("Focused asset staging timed out");}if(child.ExitCode!=0)throw new InvalidOperationException("Focused asset staging failed: "+stderr.GetAwaiter().GetResult());UnityEngine.Debug.Log("CONTRIBUTION_FOCUSED_ASSETS "+stdout.GetAwaiter().GetResult());}
        }
    }
}
#endif
