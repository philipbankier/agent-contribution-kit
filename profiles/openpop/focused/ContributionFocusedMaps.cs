using System;
#if UNITY_6000_0_OR_NEWER
using UnityEngine;
#endif
namespace Ashfall.Integration.Playable.World
{
    // Present only in the explicitly versioned focused condition. Source assets remain complete.
    public static class ContributionFocusedMaps
    {
        [Serializable] sealed class Selection { public string revision="",map_id="",map_folder=""; public string[] retained_stock_ids=null; }
        static Selection selection; static bool loaded;
        public static bool Includes(string id)
        {
#if UNITY_6000_0_OR_NEWER
            if(!loaded){loaded=true;var text=Resources.Load<TextAsset>("ContributionFocusedMaps");
                if(text==null)throw new InvalidOperationException("Configure the focused APK's selected map before running/building.");
                selection=JsonUtility.FromJson<Selection>(text.text);
                if(selection==null||selection.revision!="focused-apk-v1"||String.IsNullOrEmpty(selection.map_id)||selection.retained_stock_ids==null||selection.retained_stock_ids.Length!=1||selection.retained_stock_ids[0]!=R23MapCatalog.PaintballId)throw new InvalidOperationException("Invalid focused map selection");}
            return id==selection.map_id||id==R23MapCatalog.PaintballId;
#else
            return true;
#endif
        }
    }
}
