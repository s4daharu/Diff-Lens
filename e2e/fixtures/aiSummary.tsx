import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { AiSummaryDialog } from '../../src/components/AiSummaryDialog';
import { DEFAULT_OPTIONS, type DiffResult, type DiffRow } from '../../src/lib/types';

const row = (kind: 'equal' | 'added', n: number, value: string): DiffRow => ({
  kind, oldNum: kind === 'equal' ? n : null, oldLine: kind === 'equal' ? value : null,
  newNum: n, newLine: value,
});
const rows = [row('equal',1,'Never include common material'), row('added',2,'first block'),
  row('equal',3,'Never include common material'), row('added',4,'second block')];
const result: DiffResult = { rows, stats:{oldLines:2,newLines:4,added:2,removed:0,changed:0,unchanged:2}, timeMs:1, aborted:false };
export function Demo() {
  const [open,setOpen] = useState(false);
  return <><button onClick={()=>setOpen(true)}>Review</button>{open &&
    <AiSummaryDialog result={result} options={DEFAULT_OPTIONS} selection={{first:rows[1],last:rows[1]}}
      onClose={()=>setOpen(false)}/>}</>;
}
createRoot(document.getElementById('root')!).render(<Demo/>);
