"""Create a fully synthetic, styled XLSX without reading any source transactions."""
from pathlib import Path
from datetime import date, timedelta
from zipfile import ZipFile, ZIP_DEFLATED
import xml.etree.ElementTree as ET

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / 'FORM_BA_STOP_DUMMY_10_BARIS.xlsx'
NS = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
ET.register_namespace('', NS)
def el(tag, attrs=None, **kwargs):
    return ET.Element('{'+NS+'}'+tag, attrs or {}, **kwargs)
def sub(parent, tag, attrs=None):
    node = el(tag, attrs)
    parent.append(node)
    return node
def col(index):
    result = ''
    while index:
        index, remainder = divmod(index-1, 26)
        result = chr(65+remainder)+result
    return result
def xml(element):
    return ET.tostring(element, encoding='utf-8', xml_declaration=True)

class Sheet:
    def __init__(self, name, widths, portrait=False):
        self.name, self.widths, self.portrait = name, widths, portrait
        self.cells, self.heights, self.merges = {}, {}, []
        self.freeze, self.filter, self.printarea, self.breaks = None, None, None, []
        self.hidden_rows = set()
    def put(self, row, column, value, style=0):
        self.cells[row, column] = (value, style)
    def merge(self, row, start, end, value, style=0, height=None):
        self.put(row, start, value, style)
        if end > start:
            self.merges.append(f'{col(start)}{row}:{col(end)}{row}')
        if height:
            self.heights[row] = height
    def encode(self):
        root = el('worksheet')
        maxrow = max(r for r,c in self.cells)
        maxcol = max(c for r,c in self.cells)
        sub(root, 'sheetPr').append(el('pageSetUpPr', {'fitToPage':'1'}))
        sub(root, 'dimension', {'ref':f'A1:{col(maxcol)}{maxrow}'})
        view = sub(sub(root, 'sheetViews'), 'sheetView', {'workbookViewId':'0','showGridLines':'0'})
        if self.freeze:
            sub(view, 'pane', {'xSplit':'0','ySplit':str(self.freeze),'topLeftCell':f'A{self.freeze+1}','activePane':'bottomLeft','state':'frozen'})
        sub(root, 'sheetFormatPr', {'defaultRowHeight':'18'})
        cols = sub(root, 'cols')
        for i, width in enumerate(self.widths, 1):
            sub(cols, 'col', {'min':str(i),'max':str(i),'width':str(width),'customWidth':'1'})
        data = sub(root, 'sheetData')
        for r in range(1,maxrow+1):
            attrs = {'r':str(r)}
            if r in self.heights:
                attrs.update(ht=str(self.heights[r]),customHeight='1')
            if r in self.hidden_rows:
                attrs.update(hidden='1',ht='0',customHeight='1')
            row = sub(data, 'row', attrs)
            for c in range(1,maxcol+1):
                if (r,c) not in self.cells:
                    continue
                value,style = self.cells[r,c]
                cell = sub(row,'c',{'r':f'{col(c)}{r}','s':str(style)})
                if isinstance(value,date):
                    sub(cell,'v').text = str((value-date(1899,12,30)).days)
                elif isinstance(value,(int,float)):
                    sub(cell,'v').text = str(value)
                elif value is not None:
                    cell.set('t','inlineStr')
                    textnode = sub(sub(cell,'is'),'t')
                    textnode.set('{http://www.w3.org/XML/1998/namespace}space','preserve')
                    textnode.text = str(value)
        if self.filter:
            sub(root,'autoFilter',{'ref':self.filter})
        if self.merges:
            merged = sub(root,'mergeCells',{'count':str(len(self.merges))})
            for ref in self.merges:
                sub(merged,'mergeCell',{'ref':ref})
        sub(root,'printOptions',{'horizontalCentered':'1'})
        sub(root,'pageMargins',{'left':'0.3','right':'0.3','top':'0.3','bottom':'0.35','header':'0.12','footer':'0.15'})
        sub(root,'pageSetup',{'paperSize':'9','orientation':'portrait' if self.portrait else 'landscape','fitToWidth':'1','fitToHeight':'0'})
        footer = sub(root,'headerFooter')
        sub(footer,'oddFooter').text = '&L DUMMY - BUKAN DOKUMEN RESMI&R Halaman &P / &N'
        if self.breaks:
            breaks = sub(root,'rowBreaks',{'count':str(len(self.breaks)),'manualBreakCount':str(len(self.breaks))})
            for row in self.breaks:
                sub(breaks,'brk',{'id':str(row),'min':'0','max':'16383','man':'1'})
        return xml(root)

def styles():
    root=el('styleSheet')
    fmts=sub(root,'numFmts',{'count':'2'})
    sub(fmts,'numFmt',{'numFmtId':'164','formatCode':'dd mmm yyyy'})
    sub(fmts,'numFmt',{'numFmtId':'165','formatCode':'0.0000'})
    fonts=sub(root,'fonts',{'count':'6'})
    for name,size,bold,color in [('Calibri',11,False,'35483D'),('Calibri',11,True,'FFFFFF'),('Calibri',15,True,'225C45'),('Times New Roman',11,False,'000000'),('Times New Roman',12,True,'000000'),('Calibri',10,False,'94631D')]:
        font=sub(fonts,'font');sub(font,'sz',{'val':str(size)});sub(font,'name',{'val':name});sub(font,'color',{'rgb':'FF'+color})
        if bold: sub(font,'b')
    fills=sub(root,'fills',{'count':'5'})
    for pattern,color in [('none',None),('gray125',None),('solid','27634E'),('solid','F1F6ED'),('solid','FFF3D9')]:
        f=sub(sub(fills,'fill'),'patternFill',{'patternType':pattern})
        if color: sub(f,'fgColor',{'rgb':'FF'+color});sub(f,'bgColor',{'indexed':'64'})
    borders=sub(root,'borders',{'count':'2'})
    for bordered in [False,True]:
        border=sub(borders,'border')
        for side in ['left','right','top','bottom']:
            edge=sub(border,side,{'style':'thin'} if bordered else {})
            if bordered: sub(edge,'color',{'rgb':'FFE0E8DC'})
        sub(border,'diagonal')
    base=sub(root,'cellStyleXfs',{'count':'1'});sub(base,'xf',{'numFmtId':'0','fontId':'0','fillId':'0','borderId':'0'})
    # default, title, notice, header, text, decimal, count, date, total,
    # form body, form title, form signature, form notice.
    specs=[(0,0,0,0,'left'),(2,0,0,0,'left'),(5,4,0,0,'left'),(1,2,1,0,'center'),(0,0,1,0,'left'),(0,0,1,165,'right'),(0,0,1,0,'center'),(0,0,1,164,'center'),(2,3,1,0,'left'),(3,0,0,0,'left'),(4,0,0,0,'center'),(3,0,0,0,'center'),(5,4,0,0,'center')]
    xfs=sub(root,'cellXfs',{'count':str(len(specs))})
    for font,fill,border,fmt,align in specs:
        xf=sub(xfs,'xf',{'fontId':str(font),'fillId':str(fill),'borderId':str(border),'numFmtId':str(fmt),'xfId':'0','applyAlignment':'1','applyNumberFormat':'1','applyFont':'1','applyFill':'1'})
        sub(xf,'alignment',{'horizontal':align,'vertical':'center','wrapText':'1'})
    sub(sub(root,'cellStyles',{'count':'1'}),'cellStyle',{'name':'Normal','xfId':'0','builtinId':'0'})
    return xml(root)

units=[('CIREBON KOTA','CIKO'),('CILIMUS','CLM'),('KUNINGAN','KNG'),('CILEDUG','CLD'),('SUMBER','SBR')]
scenarios=[
    ('PENARIKAN SUTR DUMMY',.120,0,'',0),
    ('PENARIKAN SUTM DAN GARDU PORTAL DUMMY',0,.180,'Gardu Portal',100),
    ('PENARIKAN SUTM DAN GARDU CANTOL DUMMY',.075,.220,'Gardu Cantol',50),
    ('PERLUASAN SUTR DUMMY',.250,0,'',0),
    ('UPRATING TRAFO GARDU PORTAL DUMMY',0,0,'Gardu Portal',160),
    ('PENARIKAN SUTM SUTR DAN GARDU PORTAL DUMMY',.150,.300,'Gardu Portal',250),
    ('PENARIKAN SKTM DAN GARDU TEMBOK DUMMY',0,.100,'Gardu Tembok',100),
    ('PERLUASAN SUTR DAN BOX APP DUMMY',.185,0,'',0),
    ('UPRATING TRAFO GARDU CANTOL DUMMY',0,0,'Gardu Cantol',160),
    ('PENARIKAN SUTR DUMMY',.090,0,'',0),
]
records=[]
for index,(description,jtr,jtm,gardu,capacity) in enumerate(scenarios,1):
    unit,code=units[(index-1)%5]
    start=date(2026,2,1)+timedelta(days=(index-1)*2)
    end=start+timedelta(days=5)
    records.append(dict(no=index,unit=unit,code=code,customer=f'PELANGGAN DUMMY {index:02}',wo=f'DUMMY-WO-2026-{index:03}',spk=900000+index,supervisor=f'PENGAWAS DUMMY {index:02}',vendor=f'PT VENDOR DUMMY {index:02}',start=start,end=end,description=description,jtr=jtr,jtm=jtm,gardu=gardu,capacity=capacity,pt=end+timedelta(days=1),stop=end+timedelta(days=2),number_pt=f'{index:03}.BA.PT/DUMMY-{code}/II/2026',number_stop=f'{index:03}.BA.STOP/DUMMY-{code}/II/2026',spk_full=f'DUMMY/SPK/{index:03}/II/2026',maker=f'PEMBUAT DUMMY {code}',party1=f'PIHAK SATU DUMMY {code}',party2=f'PIHAK DUA DUMMY {code}'))

main=Sheet('DATA DUMMY',[7,20,29,12,12,11,11,11,11,25,26,23,26,28,16,16,52,25])
main.merge(1,1,18,'DATA DUMMY - 10 PEKERJAAN FIKTIF UNTUK LATIHAN MAIL MERGE',1,28)
main.merge(2,1,18,'BUKAN DATA ASLI / BUKAN DOKUMEN RESMI. Label ULP mengikuti pilihan aplikasi; seluruh identitas dan transaksi adalah simulasi.',2,30)
main.merge(3,1,3,'DATA PEKERJAAN SIMULASI',3,26)
for c,label in [(4,'JTR'),(5,'JTM'),(18,'NYALA')]:
    main.put(3,c,label,3);main.merges.append(f'{col(c)}3:{col(c)}4')
main.merge(3,6,9,'TRAFO - JUMLAH UNIT / KAPASITAS kVA',3)
main.merge(3,10,16,'SPK & WO JASA KONSTRUKSI - DUMMY',3)
headers=['NO','ULP','NAMA PELANGGAN DARI RAB',None,None,'TRAFO 50','TRAFO 100','TRAFO 160','TRAFO 250','JENIS KR','NO WO','NO SPK (HANYA ANGKA)','PENGAWAS UP3','VENDOR','TANGGAL AWAL','TANGGAL AKHIR','PEKERJAAN',None]
for c,label in enumerate(headers,1):
    if label: main.put(4,c,label,3)
main.heights[4]=35
main.merge(5,1,3,'JUMLAH',8)
for row,r in enumerate(records,6):
    category=', '.join(v for v,yes in [('SUTR',r['jtr']>0),('SKTM' if r['no']==7 else 'SUTM',r['jtm']>0),('GARDU',r['capacity']>0)] if yes)
    values=[r['no'],r['unit'],r['customer'],r['jtr'],r['jtm'],*[int(r['capacity']==c) for c in [50,100,160,250]],category,r['wo'],r['spk'],r['supervisor'],r['vendor'],r['start'],r['end'],r['description'],'SELESAI DAN NYALA']
    for c,v in enumerate(values,1):main.put(row,c,v,7 if c in [15,16] else 5 if c in [4,5] else 6 if c in [1,6,7,8,9,12] else 4)
    main.heights[row]=34
main.merge(16,1,3,'TOTAL - BUKAN DATA PEKERJAAN',8,26)
for c,key in [(4,'jtr'),(5,'jtm')]:main.put(16,c,round(sum(r[key] for r in records),6),5)
for c,cap in enumerate([50,100,160,250],6):main.put(16,c,sum(r['capacity']==cap for r in records),6)
main.freeze=4;main.filter='A4:R15';main.printarea='A1:R16'

surat_headers=['NO WO','TANGGAL BA PEMASUKAN','NOMOR BA PEMASUKAN','TANGGAL BA STOP','NOMOR BA STOP','NOMOR SP/SPK LENGKAP','NAMA PEMBUAT','JABATAN PEMBUAT','NAMA PIHAK PERTAMA','JABATAN PIHAK PERTAMA','NAMA PIHAK KEDUA','JABATAN PIHAK KEDUA','JABATAN PENGOPERASIAN','TEMPAT BA','KOTA']
surat=Sheet('DATA SURAT',[27,20,42,20,44,35,30,24,33,28,33,32,29,44,22])
surat.merge(1,1,15,'DATA SURAT DUMMY - ACUAN PELENGKAPAN 10 PEKERJAAN',1,28)
surat.merge(2,1,15,'Data fiktif untuk pengisian surat. Sheet ini tidak diimpor otomatis oleh aplikasi saat ini.',2,27)
for c,label in enumerate(surat_headers,1):surat.put(3,c,label,3)
surat.heights[3]=35
for row,r in enumerate(records,4):
    values=[r['wo'],r['pt'],r['number_pt'],r['stop'],r['number_stop'],r['spk_full'],r['maker'],'TL Teknik DUMMY',r['party1'],'Manajer ULP DUMMY',r['party2'],'Supervisor Distribusi DUMMY','Supervisor Distribusi DUMMY',f'Kantor Simulasi DUMMY {r["code"]}','Kota Simulasi DUMMY']
    for c,v in enumerate(values,1):surat.put(row,c,v,7 if c in [2,4] else 4)
    surat.heights[row]=35
surat.freeze=3;surat.filter='A3:O13';surat.printarea='A1:O13'

aktiva=Sheet('AKTIVA DUMMY',[27,13,13,13,16,24,15,20,20,17,28,48])
aktiva.merge(1,1,12,'RINCIAN AKTIVA DUMMY - SATU BARIS PER PEKERJAAN',1,28)
aktiva.merge(2,1,12,'Satuan simulasi: jaringan KMS, gardu SET, kapasitas trafo kVA. Aktiva lain dinyatakan tidak berlaku. Bukan hasil survei lapangan.',2,30)
for c,label in enumerate(['NO WO','SUTR (KMS)','SUTM (KMS)','SKTM (KMS)','SLTM INDOOR','JENIS GARDU','GARDU (SET)','JUMLAH TRAFO','KAPASITAS (kVA)','BOX APP (SET)','AKTIVA LAIN','KETERANGAN'],1):aktiva.put(3,c,label,3)
aktiva.heights[3]=35
for row,r in enumerate(records,4):
    values=[r['wo'],r['jtr'],r['jtm'] if r['no']!=7 else 0,r['jtm'] if r['no']==7 else 0,0,r['gardu'] or 'Tidak berlaku',int(r['capacity']>0),int(r['capacity']>0),r['capacity'],int(r['no']==8),'Tidak berlaku',r['description']]
    for c,v in enumerate(values,1):aktiva.put(row,c,v,5 if c in [2,3,4] else 6 if c in [5,7,8,9,10] else 4)
    aktiva.heights[row]=33
aktiva.freeze=3;aktiva.filter='A3:L13';aktiva.printarea='A1:L13'

form=Sheet('BASTOP CAB',[7]*13,portrait=True)
for row in range(1,107):form.heights[row]=14
form.hidden_rows.update(range(44,57))
first=records[0]
def line(row,value,bold=False,height=None,start=1,end=13,center=False):
    form.merge(row,start,end,value,10 if bold else 11 if center else 9,height)
def kop(start):
    line(start,'PT. PLN (PERSERO) - CONTOH DUMMY')
    line(start+1,'UNIT DISTRIBUSI SIMULASI DUMMY')
    line(start+2,f'UP3 DUMMY - ULP {first["unit"]}')
def tanggal(d):
    days=['Senin','Selasa','Rabu','Kamis','Jumat','Sabtu','Minggu']
    return f'{days[d.weekday()]}, {d.day} Februari {d.year}'
def asset_line(row,label,value):
    form.merge(row,1,4,label,9)
    form.put(row,5,':',9)
    form.merge(row,6,13,value,9)
kop(1)
line(5,'BERITA ACARA PEMASUKKAN TEGANGAN',True,22)
line(7,'No. : '+first['number_pt'])
line(9,'Pada hari ini, '+tanggal(first['pt'])+', bertempat di',height=19)
line(10,'Kantor Simulasi DUMMY CIKO, UP3 DUMMY - ULP CIREBON KOTA.')
line(12,'Kami yang bertanda tangan di bawah ini:')
line(14,'Supervisor Distribusi DUMMY pada PT. PLN (PERSERO) - CONTOH DUMMY,')
line(15,'Unit Distribusi Simulasi DUMMY, UP3 DUMMY - ULP CIREBON KOTA.')
line(17,'Telah melakukan Pengoperasian Jaringan Aset Distribusi')
line(18,'untuk '+first['description']+' pada '+first['customer']+'.',height=27)
line(20,'Adapun volume fisik yang terpasang atas aktiva-aktiva adalah sebagai berikut:',height=22)
for row,label,value in [(22,'S U T M','- KMS'),(23,'S U T R','0,1200 KMS'),(24,'P M C B','- BUAH'),(25,'P H B T M','LBS - BH / TP - BH / CB - BH / VT metering - BH'),(26,'Gardu Cantol','- SET / - kVA'),(27,'Gardu Portal','- SET / - kVA'),(28,'Gardu Tembok','- SET / - kVA'),(29,'BOX APP 3 FASA','- SET'),(30,'Pelaksana',first['vendor'])]:asset_line(row,label,value)
form.heights[25]=27
line(33,'Demikian Berita Acara Pemasukkan Tegangan ini dibuat dengan sebenarnya dan ditandatangani',height=22)
line(34,'pada hari, tanggal, dan tempat tersebut di atas.')
line(36,'Kota Simulasi DUMMY, 7 Februari 2026',start=8,end=13,center=True,height=25)
line(37,'Yang membuat',start=8,end=13,center=True)
line(38,'TL Teknik DUMMY',start=8,end=13,center=True)
line(42,first['maker'],start=8,end=13,center=True)
line(43,'DUMMY - BUKAN DOKUMEN RESMI',start=1,end=13,center=True)
kop(57)
line(61,'BERITA ACARA SERAH TERIMA OPERASI PENGUSAHAAN',True,23)
line(62,'( S T O P )',True,18)
line(63,'No. : '+first['number_stop'])
line(65,'Pada hari ini, '+tanggal(first['stop'])+', bertempat di',height=20)
line(66,'Kantor Simulasi DUMMY CIKO, UP3 DUMMY - ULP CIREBON KOTA.')
line(68,'Kami yang bertanda tangan di bawah ini:')
form.merge(70,1,4,'I. '+first['party1'],9,30);form.put(70,5,':',9);form.merge(70,6,13,'Manajer ULP DUMMY pada PT. PLN (PERSERO) - CONTOH DUMMY',9)
line(71,'UP3 DUMMY - ULP CIREBON KOTA, selanjutnya disebut PIHAK PERTAMA.',start=6,end=13,height=24)
form.merge(72,1,4,'II. '+first['party2'],9,30);form.put(72,5,':',9);form.merge(72,6,13,'Supervisor Distribusi DUMMY pada PT. PLN (PERSERO) - CONTOH DUMMY',9)
line(73,'UP3 DUMMY - ULP CIREBON KOTA, selanjutnya disebut PIHAK KEDUA.',start=6,end=13,height=24)
line(75,'Telah mengadakan Serah Terima Operasi Pengusahaan (STOP) untuk pekerjaan',height=19)
line(76,first['description']+' pada '+first['customer']+'.',height=25)
line(78,'1. PIHAK PERTAMA menyerahkan kepada PIHAK KEDUA dan PIHAK KEDUA menerima dari',height=22)
line(79,'PIHAK PERTAMA atas aktiva-aktiva:')
for row,label,value in [(81,'S U T M','- KMS'),(82,'S K T M','- KMS'),(83,'S L T M INDOOR','-'),(84,'Gardu Cantol','- SET / - kVA'),(85,'Gardu Portal','- SET / - kVA'),(86,'Gardu Tembok','- SET / - kVA'),(87,'S U T R','0,1200 KMS'),(88,'Pelaksana',first['vendor']),(89,'No. SP/SPK',first['spk_full'])]:asset_line(row,label,value)
line(90,'Termasuk segala hak dan kewajiban serta tanggung jawab atas pengelolaan pengusahaan dan',height=20)
line(91,'pemanfaatannya secara rutin aktiva tersebut.')
line(93,'2. Pada berita acara ini dilampirkan percobaan pemasukan tegangan dengan referensi',height=20)
line(94,first['number_pt'])
line(96,'Demikian berita acara ini dibuat dengan sebenarnya dan ditandatangani pada hari, tanggal,',height=20)
line(97,'dan tempat tersebut di atas dalam rangkap 4 (empat).')
line(100,'Yang Menyerahkan',start=2,end=6,center=True);line(100,'Yang Menerima',start=9,end=13,center=True)
line(101,'PIHAK KESATU',start=2,end=6,center=True);line(101,'PIHAK KEDUA',start=9,end=13,center=True)
line(105,first['party1'],start=2,end=6,center=True,height=24);line(105,first['party2'],start=9,end=13,center=True)
line(106,'Manajer ULP DUMMY',start=2,end=6,center=True);line(106,'Supervisor Distribusi DUMMY',start=9,end=13,center=True)
form.printarea='A1:M106';form.breaks=[56]

guide=Sheet('PETUNJUK',[6,31,26,26,26,24],portrait=True)
guide.merge(1,1,6,'PETUNJUK DATA DUMMY - 10 PEKERJAAN',1,30)
notes=[
 'Seluruh nama pelanggan, vendor, pengawas, pejabat, nomor WO, SPK, BA, tanggal, dan volume dibuat fiktif. Tidak menyalin transaksi asli.',
 'Label lima ULP dipertahankan agar cocok dengan pilihan aplikasi. Identitas organisasi pada contoh surat ditandai DUMMY.',
 'DATA DUMMY: 10 baris pekerjaan di A6:R15. Gunakan sheet ini saat mengunggah ke Arus. Header di baris 4, baris 5 dan 16 bukan pekerjaan.',
 'DATA SURAT: tanggal BA, nomor lengkap, nama/jabatan pihak, dan tempat untuk masing-masing dari 10 WO. Acuan pengisian manual; belum diimpor otomatis.',
 'AKTIVA DUMMY: rincian volume, jenis gardu, jumlah dan kapasitas trafo. Acuan pengisian manual; jenis gardu tidak disimpulkan dari kapasitas.',
 'BASTOP CAB: satu contoh pasangan surat terisi untuk DUMMY-WO-2026-001, mengikuti dua format surat pada workbook referensi. Bukan tambahan baris pekerjaan.',
 'Saat uji aplikasi, buat profil dan penugasan pejabat DUMMY yang sesuai. Jabatan pembuat: TL Teknik DUMMY; pihak pertama: Manajer ULP DUMMY; pihak kedua: Supervisor Distribusi DUMMY.',
 'Contoh periode penugasan DUMMY: 1 Januari 2026 sampai 31 Desember 2026. Satuan dalam dataset ini sengaja ditetapkan KMS dan kVA untuk simulasi, bukan penetapan satuan sumber asli.',
 'Seluruh status pekerjaan pada data contoh adalah SELESAI DAN NYALA, nomor WO unik, dan volume relevan positif. Tidak ada error Excel atau nama asli pada contoh surat.',
 'Berkas ini dibuat untuk latihan dan pengujian. Tidak dipakai sebagai bukti pekerjaan atau surat resmi.'
]
for row,note in enumerate(notes,3):guide.put(row,1,row-2,6);guide.merge(row,2,6,note,4,58)
guide.printarea='A1:F12'
sheets=[main,surat,aktiva,form,guide]

types=ET.Element('Types',xmlns='http://schemas.openxmlformats.org/package/2006/content-types')
for ext,kind in [('rels','application/vnd.openxmlformats-package.relationships+xml'),('xml','application/xml')]:ET.SubElement(types,'Default',Extension=ext,ContentType=kind)
for part,kind in [('/xl/workbook.xml','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'),('/xl/styles.xml','application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml')]+[(f'/xl/worksheets/sheet{i}.xml','application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml') for i in range(1,len(sheets)+1)]:ET.SubElement(types,'Override',PartName=part,ContentType=kind)
package_rels=ET.Element('Relationships',xmlns='http://schemas.openxmlformats.org/package/2006/relationships')
ET.SubElement(package_rels,'Relationship',Id='rId1',Type=REL+'/officeDocument',Target='xl/workbook.xml')
workbook=el('workbook');sub(workbook,'workbookPr',{'date1904':'0'});sub(sub(workbook,'bookViews'),'workbookView',{'activeTab':'0'})
entries=sub(workbook,'sheets')
relations=ET.Element('Relationships',xmlns='http://schemas.openxmlformats.org/package/2006/relationships')
for i,sheet in enumerate(sheets,1):
    sub(entries,'sheet',{'name':sheet.name,'sheetId':str(i),'{'+REL+'}id':f'rId{i}'})
    ET.SubElement(relations,'Relationship',Id=f'rId{i}',Type=REL+'/worksheet',Target=f'worksheets/sheet{i}.xml')
ET.SubElement(relations,'Relationship',Id='rIdStyles',Type=REL+'/styles',Target='styles.xml')
names=sub(workbook,'definedNames')
for i,sheet in enumerate(sheets):
    name=sub(names,'definedName',{'name':'_xlnm.Print_Area','localSheetId':str(i)})
    name.text="'"+sheet.name+"'!"+':'.join('$'+''.join(filter(str.isalpha,cell))+'$'+''.join(filter(str.isdigit,cell)) for cell in sheet.printarea.split(':'))
with ZipFile(OUTPUT,'w',ZIP_DEFLATED) as archive:
    archive.writestr('[Content_Types].xml',xml(types));archive.writestr('_rels/.rels',xml(package_rels))
    archive.writestr('xl/workbook.xml',xml(workbook));archive.writestr('xl/_rels/workbook.xml.rels',xml(relations));archive.writestr('xl/styles.xml',styles())
    for i,sheet in enumerate(sheets,1):archive.writestr(f'xl/worksheets/sheet{i}.xml',sheet.encode())
print(f'{OUTPUT}\n10 pekerjaan dummy | {len(sheets)} sheet | {OUTPUT.stat().st_size:,} bytes')
