'use client';

import {useId,useState} from 'react';
import {Download} from 'lucide-react';
import {Button} from './ui';

export function ZipDownload({jobId,label,variant='primary'}:{jobId:string;label:string;variant?:'primary'|'secondary'}) {
  const [open,setOpen]=useState(false),choicesId=useId();
  const href=`/api/jobs/${jobId}/download`;
  return <div className="zip-download">
    <Button type="button" variant={variant} onClick={()=>setOpen(value=>!value)} aria-expanded={open} aria-controls={choicesId}><Download size={16}/> {label}</Button>
    <div className="zip-download-options" id={choicesId} role="group" aria-label="Susunan folder ZIP" hidden={!open}>
      <a className="button button-secondary" href={`${href}?layout=all`}>Unduh semua</a>
      <a className="button button-secondary" href={`${href}?layout=monthly`}>Kelompokkan per bulan</a>
    </div>
  </div>;
}
