'use client';
import type {Asset,RawWork} from '../../shared/domain';
import {Field} from './ui';
import {NETWORK_TYPES,GARDU_TYPES,needsNetworkChoice,needsGarduChoice} from '../../shared/asset-scope';
export function AssetScopePicker({raw,assets,disabled,include}:{raw:RawWork;assets:Asset[];disabled:boolean;include:(type:string)=>void}) {
  return <><div className="callout"><p>Periksa daftar aktiva yang terpasang. Data sumber menjadi usulan volume; jenis jaringan dan gardu dipilih sesuai realisasi. Konfirmasi daftar sekali setelah lengkap.</p></div><div className="form-grid asset-scope-choices">
    {needsNetworkChoice(raw,assets)&&<Field label="Jenis jaringan untuk JTM" hint="JTM pada sumber belum menentukan SUTM, SKTM, atau SLTM."><select disabled={disabled} value="" onChange={e=>include(e.target.value)}><option value="">Pilih jenis jaringan terpasang</option>{NETWORK_TYPES.map(type=><option key={type}>{type}</option>)}</select></Field>}
    {needsGarduChoice(raw,assets)&&<Field label="Jenis gardu untuk trafo" hint="Kapasitas trafo diambil dari sumber. Jumlah gardu perlu diisi sesuai realisasi."><select disabled={disabled} value="" onChange={e=>include(e.target.value)}><option value="">Pilih jenis gardu terpasang</option>{GARDU_TYPES.map(type=><option key={type}>{type}</option>)}</select></Field>}
    <Field label="Tambah jenis aktiva" hint="Tambahkan aktiva lain yang memang ada pada pekerjaan ini."><select disabled={disabled} value="" onChange={e=>include(e.target.value)}><option value="">Pilih aktiva tambahan</option>{assets.filter(a=>a.state!=='present').map(a=><option key={a.type}>{a.type}</option>)}</select></Field>
  </div></>;
}
