/** Metadata and rendering order are not score changes. Unknown scans are never assumed identical. */
export function placementScoreValues(report:any){
 if(!Number.isFinite(report?.score?.raw)||!Number.isFinite(report?.score?.max)||!Array.isArray(report?.areas)||report.areas.some((a:any)=>typeof a.area!=='string'||!Number.isFinite(a.earned)||!Number.isFinite(a.possible)))return null;
 const areas=report.areas.map((a:any)=>({area:a.area.trim().replace(/_/g,'-'),earned:a.earned,possible:a.possible}));
 areas.sort((a:any,b:any)=>a.area.localeCompare(b.area)||a.earned-b.earned||a.possible-b.possible);
 return JSON.stringify({raw:report.score.raw,max:report.score.max,areas});
}
export function samePlacementScores(a:any,b:any){
 const scan=a?.sourceScan?.id;
 if(typeof scan!=='string'||!scan||scan!==b?.sourceScan?.id)return false;
 const values=placementScoreValues(a);return values!==null&&values===placementScoreValues(b);
}
