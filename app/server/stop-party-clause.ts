const HANDOVER_CLAUSE=/^\s*(?:1[.)]\s*PIHAK[ \t]+PERTAMA\s+menyerahkan\b|PIHAK[ \t]+PERTAMA\s+atas\s+aktiva\b)/i;

export function stopPartyClauseRuns(value:string) {
  if(!HANDOVER_CLAUSE.test(value))return;
  return value.split(/(\bPIHAK[ \t]+(?:PERTAMA|KEDUA)\b)/gi)
    .map((text,index)=>({text,emphasized:index%2===1}))
    .filter(run=>run.text.length>0);
}
