import type { Metadata, Viewport } from 'next';
import './globals.css';
import './workflow.css';
import './masters.css';
export const metadata:Metadata={title:'Arus — Ruang kerja dokumen PLN',description:'Dari data pekerjaan menjadi berita acara yang terverifikasi.',icons:{icon:'/favicon.svg'}};
export const viewport:Viewport={viewportFit:'cover',interactiveWidget:'resizes-content'};
export default function Layout({children}:{children:React.ReactNode}) {return <html lang="id"><body>{children}</body></html>;}
