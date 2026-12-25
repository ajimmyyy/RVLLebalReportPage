export async function downloadAssignmentImage(dialog:HTMLDialogElement,weekStart:string){
  const table=dialog.querySelector('table')!;
  const bounds=table.getBoundingClientRect();
  const padding=24,tableTop=96;
  const width=Math.ceil(bounds.width)+2*padding,height=Math.ceil(bounds.height)+tableTop+padding;
  // Keep long reports within common browser canvas limits.
  const scale=Math.min(2,16384/width,16384/height,Math.sqrt(16_000_000/(width*height)));
  const canvas=document.createElement('canvas');
  canvas.width=Math.ceil(width*scale);
  canvas.height=Math.ceil(height*scale);
  const context=canvas.getContext('2d');
  if(!context)throw new Error('Canvas unavailable');
  const ctx=context;
  const theme=getComputedStyle(dialog);
  ctx.fillStyle=theme.backgroundColor;
  ctx.fillRect(0,0,canvas.width,canvas.height);
  ctx.scale(scale,scale);
  ctx.textBaseline='middle';

  function drawText(element:Element,text:string,x:number,y:number){
    const style=getComputedStyle(element);
    ctx.font=`${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    ctx.fillStyle=style.color;
    ctx.fillText(text,x,y);
  }
  const title=dialog.querySelector('h2')!;
  const summary=dialog.querySelector('#weekly-assignments-summary')!;
  drawText(title,title.textContent!,padding,36);
  drawText(summary,summary.textContent!,padding,68);

  for(const row of table.rows){
    // Row positions stay relative to the full table even when the header is sticky.
    const y=tableTop+row.getBoundingClientRect().top-bounds.top;
    const background=getComputedStyle(row).backgroundColor;
    for(const cell of row.cells){
      const rect=cell.getBoundingClientRect();
      const x=padding+rect.left-bounds.left;
      const style=getComputedStyle(cell);
      ctx.fillStyle=row.parentElement===table.tHead?style.backgroundColor:background;
      ctx.fillRect(x,y,rect.width,rect.height);
      ctx.fillStyle=theme.getPropertyValue('--assignment-line');
      ctx.fillRect(x,y+rect.height-1,rect.width,1);

      const english=cell.querySelector('[lang="en"]');
      const centered=style.textAlign==='center';
      ctx.textAlign=centered?'center':'left';
      const left=x+(centered?rect.width/2:parseFloat(style.paddingLeft));
      const middle=y+rect.height/2;
      drawText(cell.querySelector('strong')??cell,cell.firstChild?.textContent??"",left,middle-(english?7:0));
      if(english)drawText(english,english.textContent!,left,middle+8);
    }
  }

  const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,'image/png'));
  if(!blob)throw new Error('PNG encoding failed');
  const link=document.createElement('a');
  link.href=URL.createObjectURL(blob);
  link.download=`當週工作分配_${weekStart}.png`;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),60000);
}
