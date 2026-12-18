import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { AiSummaryDialog } from '../src/components/AiSummaryDialog';
import { DEFAULT_OPTIONS, type DiffResult } from '../src/lib/types';
test('discloses model downloads, missing capability and ignored-line caveats without rendering source text on opening', () => {
 const result: DiffResult={ rows:[{kind:'added',oldLine:null,oldNum:null,newLine:'PRIVATE-SOURCE-DATA',newNum:1}],aborted:false,timeMs:0,stats:{added:1,removed:0,changed:0,unchanged:0,oldLines:0,newLines:1} };
 const html=renderToStaticMarkup(createElement(AiSummaryDialog,{result,selection:null,options:{...DEFAULT_OPTIONS,ignoreCase:true},onClose:()=>{}}));
 for (const label of ['On-device AI summary','download','Generate','case','Original and changed','unavailable','Whole comparison']) assert.ok(html.toLowerCase().includes(label.toLowerCase()),label);
 assert.ok(!html.includes('PRIVATE-SOURCE-DATA'));
});
