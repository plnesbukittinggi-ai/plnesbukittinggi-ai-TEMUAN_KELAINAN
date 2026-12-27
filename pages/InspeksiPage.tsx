import React, { useState, useEffect, useRef, useMemo } from 'react';
import { LoginSession, TemuanData, Feeder, Keterangan, Tujuan, Pekerjaan } from '../types';
import { compressImage, getDisplayImageUrl } from '../utils/image-utils';
import {
  filterKeteranganByPekerjaan,
  getValidTujuanList,
  normalizeKey,
  normalizeString,
  normalizeText
} from '../utils/masterDataUtils';
import { getInisiasiUnit } from '../services/spreadsheetService';
import { RefreshCw } from 'lucide-react';
import ImageEditor from '../src/components/ImageEditor';

interface DailyTitikData {
  date: string;
  feeder: string;
  titikAwal: string;
  titikAkhir: string;
}

const getLocalDateKey = (date: Date = new Date()): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
};

const buildDailyTitikStorageKey = (session: LoginSession): string => {
  let unitRaw = 'default';
  try {
    const unit = getInisiasiUnit();
    unitRaw =
      unit?.id ||
      unit?.kodeUL ||
      unit?.namaUL ||
      localStorage.getItem('imonex_selected_kode_ul') ||
      localStorage.getItem('imonex_selected_ul') ||
      'default';
  } catch {
    unitRaw = 'default';
  }
  const unitKey = normalizeKey(unitRaw) || 'default';
  const ulpKey = normalizeKey(session.ulp || 'default') || 'default';
  const insp1Key = normalizeKey(session.inspektor1 || 'none') || 'none';
  const insp2Key = normalizeKey(session.inspektor2 || 'none') || 'none';
  return `imonex_titik_harian_${unitKey}_${ulpKey}_${insp1Key}_${insp2Key}`;
};

const readDailyTitik = (key: string): DailyTitikData | null => {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    const todayKey = getLocalDateKey();
    if (parsed.date !== todayKey) {
      localStorage.removeItem(key);
      return null;
    }
    return {
      date: String(parsed.date),
      feeder: normalizeString(parsed.feeder),
      titikAwal: normalizeString(parsed.titikAwal).toUpperCase(),
      titikAkhir: normalizeString(parsed.titikAkhir).toUpperCase()
    };
  } catch {
    return null;
  }
};

const writeDailyTitik = (key: string, data: DailyTitikData): void => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch {
    // Abaikan error penyimpanan localStorage
  }
};

const removeDailyTitik = (key: string): void => {
  if (typeof window === 'undefined') return;
  try {
    localStorage.removeItem(key);
  } catch {
    // Abaikan error penghapusan localStorage
  }
};

interface InspeksiPageProps {
  session: LoginSession;
  feeders: Feeder[];
  keteranganList: Keterangan[];
  pekerjaanList?: Pekerjaan[];
  tujuanList?: Tujuan[];
  onBack: () => void;
  onSave: (data: TemuanData) => void | boolean | Promise<void | boolean>;
  historyData?: TemuanData[];
  initialData?: TemuanData; // Support for Edit mode
  onRefreshMasterData?: () => void;
  isSyncingMasterData?: boolean;
}

const InspeksiPage: React.FC<InspeksiPageProps> = ({
  session,
  feeders,
  keteranganList,
  pekerjaanList = [],
  tujuanList = [],
  onBack,
  onSave,
  historyData = [],
  initialData,
  onRefreshMasterData,
  isSyncingMasterData = false
}) => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isLocating, setIsLocating] = useState(false);
  const [isCompressing, setIsCompressing] = useState(false);
  const [isManualGeotag, setIsManualGeotag] = useState(false);
  const [editingImage, setEditingImage] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const availableFeeders = useMemo(() => {
    const valid = (feeders || []).filter(f => f && normalizeString(f.name).length > 0);
    if (initialData?.feeder && normalizeString(initialData.feeder)) {
      const targetNorm = normalizeText(initialData.feeder);
      if (!valid.some(f => normalizeText(f.name) === targetNorm)) {
        return [
          ...valid,
          { id: `edit-feeder-${targetNorm}`, name: normalizeString(initialData.feeder), ulpId: '' }
        ];
      }
    }
    return valid;
  }, [feeders, initialData?.feeder]);

  const filteredKeteranganList = useMemo(() => {
    return filterKeteranganByPekerjaan(
      keteranganList,
      pekerjaanList,
      session.idPekerjaan,
      session.pekerjaan,
      initialData?.keterangan
    );
  }, [keteranganList, pekerjaanList, session.idPekerjaan, session.pekerjaan, initialData?.keterangan]);

  const availableTujuan = useMemo(() => {
    return getValidTujuanList(tujuanList, initialData?.Team_Tujuan);
  }, [tujuanList, initialData?.Team_Tujuan]);

  const isEditMode = !!initialData;
  const dailyStorageKey = useMemo(
    () => buildDailyTitikStorageKey(session),
    [session.ulp, session.inspektor1, session.inspektor2]
  );

  const formOpenDateRef = useRef<string>(getLocalDateKey());
  const userChangedFeederRef = useRef<boolean>(false);
  const titikBackupRef = useRef<{ titikAwal: string; titikAkhir: string }>({ titikAwal: '', titikAkhir: '' });

  const initialSavedDaily = useMemo<DailyTitikData | null>(() => {
    if (isEditMode) return null;
    return readDailyTitik(dailyStorageKey);
    // Hanya dibaca saat komponen dibuka atau kunci berubah
  }, [isEditMode, dailyStorageKey]);

  const [savedDaily, setSavedDaily] = useState<DailyTitikData | null>(initialSavedDaily);
  const [isTitikLocked, setIsTitikLocked] = useState<boolean>(
    () => !isEditMode && Boolean(initialSavedDaily?.titikAwal && initialSavedDaily?.titikAkhir)
  );
  const [isEditingTitik, setIsEditingTitik] = useState<boolean>(false);

  // Ensure prioritas is a number from the start
  const initialPrioritas = initialData?.prioritas !== undefined ? Number(initialData.prioritas) : 1;

  const matchedInitialSavedFeeder = (() => {
    if (isEditMode || !initialSavedDaily?.feeder) return '';
    const targetNorm = normalizeText(initialSavedDaily.feeder);
    const match = availableFeeders.find(f => normalizeText(f.name) === targetNorm);
    return match ? match.name : '';
  })();

  const [formData, setFormData] = useState<Partial<TemuanData>>({
    id: initialData?.id || `ID-${Date.now().toString().slice(-8)}`,
    tanggal: initialData?.tanggal || new Date().toLocaleString('id-ID'),
    pekerjaan: initialData?.pekerjaan || session.pekerjaan || 'UMUM',
    inspektor1: initialData?.inspektor1 || session.inspektor1 || '-',
    inspektor2: initialData?.inspektor2 || session.inspektor2 || '-',
    ulp: initialData?.ulp || session.ulp || '-',
    noTiang: initialData?.noTiang || '',
    noWO: initialData?.noWO || '',
    feeder: isEditMode ? (initialData?.feeder || '') : matchedInitialSavedFeeder,
    titikAwal: isEditMode
      ? normalizeString(initialData?.titikAwal).toUpperCase()
      : (initialSavedDaily?.titikAwal || ''),
    titikAkhir: isEditMode
      ? normalizeString(initialData?.titikAkhir).toUpperCase()
      : (initialSavedDaily?.titikAkhir || ''),
    alamat: initialData?.alamat || initialData?.lokasi || '',
    lokasi: initialData?.lokasi || '',
    geotag: initialData?.geotag || '',
    fotoTemuan: initialData?.fotoTemuan || '',
    keterangan: initialData?.keterangan || '',
    status: initialData?.status || 'BELUM EKSEKUSI',
    prioritas: initialPrioritas,
    catatan: initialData?.catatan || '',
    Team_Tujuan: initialData?.Team_Tujuan || ''
  });

  // Jika daftar feeder baru selesai dimuat setelah mount, isi otomatis Penyulang tersimpan bila pengguna belum mengubahnya
  useEffect(() => {
    if (isEditMode) return;
    if (userChangedFeederRef.current) return;
    if (!savedDaily || !savedDaily.feeder) return;
    if (savedDaily.date !== getLocalDateKey()) return;
    if (formData.feeder) return;
    const targetNorm = normalizeText(savedDaily.feeder);
    const matched = availableFeeders.find(f => normalizeText(f.name) === targetNorm);
    if (matched) {
      setFormData(prev => (prev.feeder ? prev : { ...prev, feeder: matched.name }));
    }
  }, [availableFeeders, isEditMode, savedDaily, formData.feeder]);

  const handleFeederChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const newFeeder = e.target.value;
    const prevFeeder = formData.feeder || '';
    const feederChanged = normalizeText(newFeeder) !== normalizeText(prevFeeder);

    if (isEditMode) {
      const matchesOriginal = normalizeText(newFeeder) === normalizeText(initialData?.feeder || '');
      if (matchesOriginal) {
        setFormData(prev => ({
          ...prev,
          feeder: newFeeder,
          titikAwal: normalizeString(initialData?.titikAwal).toUpperCase(),
          titikAkhir: normalizeString(initialData?.titikAkhir).toUpperCase()
        }));
      } else if (feederChanged) {
        setFormData(prev => ({
          ...prev,
          feeder: newFeeder,
          titikAwal: '',
          titikAkhir: ''
        }));
      } else {
        setFormData(prev => ({ ...prev, feeder: newFeeder }));
      }
      return;
    }

    userChangedFeederRef.current = true;
    const todayKey = getLocalDateKey();
    const hasValidSavedForFeeder =
      savedDaily &&
      savedDaily.date === todayKey &&
      Boolean(savedDaily.feeder) &&
      normalizeText(newFeeder) === normalizeText(savedDaily.feeder);

    if (hasValidSavedForFeeder && savedDaily) {
      setFormData(prev => ({
        ...prev,
        feeder: newFeeder,
        titikAwal: savedDaily.titikAwal,
        titikAkhir: savedDaily.titikAkhir
      }));
      setIsTitikLocked(Boolean(savedDaily.titikAwal && savedDaily.titikAkhir));
      setIsEditingTitik(false);
    } else if (feederChanged) {
      setFormData(prev => ({
        ...prev,
        feeder: newFeeder,
        titikAwal: '',
        titikAkhir: ''
      }));
      setIsTitikLocked(false);
      setIsEditingTitik(false);
    } else {
      setFormData(prev => ({ ...prev, feeder: newFeeder }));
    }
  };

  const handleStartEditTitik = () => {
    titikBackupRef.current = {
      titikAwal: formData.titikAwal || '',
      titikAkhir: formData.titikAkhir || ''
    };
    setIsEditingTitik(true);
  };

  const handleConfirmTitik = () => {
    const newAwal = String(formData.titikAwal || '').trim().toUpperCase();
    const newAkhir = String(formData.titikAkhir || '').trim().toUpperCase();
    if (!newAwal || !newAkhir) {
      alert('Titik Awal dan Titik Akhir wajib diisi.');
      return;
    }
    const todayKey = getLocalDateKey();
    formOpenDateRef.current = todayKey;
    const updatedDaily: DailyTitikData = {
      date: todayKey,
      feeder: formData.feeder || savedDaily?.feeder || '',
      titikAwal: newAwal,
      titikAkhir: newAkhir
    };
    writeDailyTitik(dailyStorageKey, updatedDaily);
    setSavedDaily(updatedDaily);
    setFormData(prev => ({
      ...prev,
      titikAwal: newAwal,
      titikAkhir: newAkhir
    }));
    setIsEditingTitik(false);
    setIsTitikLocked(true);
  };

  const handleCancelEditTitik = () => {
    setFormData(prev => ({
      ...prev,
      titikAwal: titikBackupRef.current.titikAwal,
      titikAkhir: titikBackupRef.current.titikAkhir
    }));
    setIsEditingTitik(false);
    setIsTitikLocked(true);
  };

  const fetchLocation = () => {
    if (!("geolocation" in navigator)) return;
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = `${pos.coords.latitude.toFixed(7)}, ${pos.coords.longitude.toFixed(7)}`;
        setFormData(p => ({ ...p, geotag: coords }));
        setIsLocating(false);
      },
      () => { 
        setIsLocating(false); 
        alert("Gagal mengambil lokasi secara otomatis. Gunakan input manual.");
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  };

  useEffect(() => { 
    if (!initialData) fetchLocation(); 
  }, [initialData]);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = () => {
        setEditingImage(reader.result as string);
      };
      reader.readAsDataURL(file);
    }
  };

  const openPicker = (mode: 'camera' | 'gallery') => {
    if (fileInputRef.current) {
      if (mode === 'camera') fileInputRef.current.setAttribute('capture', 'environment');
      else fileInputRef.current.removeAttribute('capture');
      fileInputRef.current.click();
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (!isEditMode) {
      const todayKey = getLocalDateKey();
      if (todayKey !== formOpenDateRef.current || (savedDaily && savedDaily.date !== todayKey)) {
        removeDailyTitik(dailyStorageKey);
        setSavedDaily(null);
        setIsTitikLocked(false);
        setIsEditingTitik(false);
        setFormData(prev => ({ ...prev, titikAwal: '', titikAkhir: '' }));
        formOpenDateRef.current = todayKey;
        alert('Tanggal perangkat telah berganti ke hari baru. Titik Awal dan Titik Akhir telah dikosongkan, mohon isi ulang.');
        return;
      }
    }

    const titikAwalClean = String(formData.titikAwal || '').trim().toUpperCase();
    const titikAkhirClean = String(formData.titikAkhir || '').trim().toUpperCase();

    const originalMissingTitik =
      isEditMode &&
      (!normalizeString(initialData?.titikAwal) || !normalizeString(initialData?.titikAkhir));
    const isFeederChangedFromOriginal =
      isEditMode && normalizeText(formData.feeder) !== normalizeText(initialData?.feeder || '');
    const requireTitik = !isEditMode || !originalMissingTitik || isFeederChangedFromOriginal;

    if (
      !formData.noTiang ||
      !formData.feeder ||
      !formData.fotoTemuan ||
      !formData.keterangan ||
      !formData.alamat ||
      (requireTitik && (!titikAwalClean || !titikAkhirClean))
    ) {
      alert('Mohon lengkapi seluruh field wajib (*)');
      return;
    }

    setIsSubmitting(true);
    // Ensure priority is number for correct storage
    const priorityValue = Number(formData.prioritas || 1);
    const payload: TemuanData = {
      ...formData,
      titikAwal: titikAwalClean,
      titikAkhir: titikAkhirClean,
      Team_Tujuan: formData.Team_Tujuan || '',
      prioritas: priorityValue,
      lokasi: formData.alamat
    } as TemuanData;

    try {
      const result = await onSave(payload);
      if (result === false) {
        setIsSubmitting(false);
        return;
      }
      if (!isEditMode) {
        const nextDaily: DailyTitikData = {
          date: getLocalDateKey(),
          feeder: payload.feeder || '',
          titikAwal: titikAwalClean,
          titikAkhir: titikAkhirClean
        };
        writeDailyTitik(dailyStorageKey, nextDaily);
        setSavedDaily(nextDaily);
      }
    } catch {
      setIsSubmitting(false);
    }
  };

  const isTitikReadOnly = !isEditMode && isTitikLocked && !isEditingTitik;
  const showTitikControls = !isEditMode && (isTitikLocked || isEditingTitik);

  return (
    <div className="pb-10">
      <div className="flex items-center gap-3 mb-8">
        <button 
          onClick={onBack} 
          className="flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-200 rounded-xl shadow-sm hover:bg-slate-50 active:scale-95 transition-all group"
        >
          <span className="text-sm font-black text-slate-900 group-hover:-translate-x-1 transition-transform">←</span>
          <span className="text-[9px] font-black text-slate-900 uppercase tracking-widest">Kembali</span>
        </button>
        <div className="flex-1 min-w-0">
          <h2 className="text-lg font-bold text-slate-900 tracking-tight truncate">{initialData ? 'Edit Data Temuan' : 'Formulir Temuan Baru'}</h2>
          <p className="text-[10px] text-indigo-600 font-bold uppercase tracking-widest truncate">
            {initialData ? 'MODE EDIT DATA' : formData.pekerjaan}
          </p>
        </div>
        {onRefreshMasterData && (
          <button
            type="button"
            onClick={onRefreshMasterData}
            disabled={isSyncingMasterData}
            title="Muat ulang Penyulang, Kelainan, dan Team Tujuan tanpa logout"
            className="flex items-center gap-1.5 px-3 py-2.5 bg-white border border-blue-200 text-[#003b71] hover:bg-blue-50 rounded-xl shadow-sm active:scale-95 transition-all text-[9px] font-black uppercase tracking-wider disabled:opacity-60 cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isSyncingMasterData ? 'animate-spin text-blue-600' : ''}`} />
            <span className="hidden sm:inline">{isSyncingMasterData ? 'Memuat...' : 'Muat Ulang Data'}</span>
          </button>
        )}
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        {initialData && (
          <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl mb-4">
             <p className="text-[10px] text-amber-800 font-bold uppercase tracking-wider">⚠️ Perhatian: Anda sedang mengubah data ID #{initialData.id.slice(-5)}</p>
          </div>
        )}

        <div className="bg-slate-900 rounded-2xl p-5 text-white shadow-lg grid grid-cols-2 gap-y-4">
          <div className="col-span-2 flex justify-between border-b border-slate-800 pb-3 mb-1">
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">ID: {formData.id}</p>
            <p className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">{formData.tanggal}</p>
          </div>
          <div>
            <p className="text-[9px] font-bold text-indigo-400 uppercase tracking-wider mb-0.5">Unit Pelaksana</p>
            <p className="text-xs font-bold">{formData.ulp}</p>
          </div>
          <div className="text-right">
            <p className="text-[9px] font-bold text-indigo-400 uppercase tracking-wider mb-0.5">Inspektorat</p>
            <p className="text-xs font-bold truncate">{formData.inspektor1} & {formData.inspektor2}</p>
          </div>
        </div>

        <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm space-y-5">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-1.5 ml-1">No. Tiang / Gardu *</label>
              <input 
                type="text" className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:border-indigo-500 transition-all uppercase"
                placeholder="Ex: T.44A" value={formData.noTiang} onChange={e => setFormData({ ...formData, noTiang: e.target.value })}
              />
            </div>
            <div>
              <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-1.5 ml-1">No. WO</label>
              <input 
                type="text" className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:border-indigo-500 transition-all"
                placeholder="2024xx" value={formData.noWO} onChange={e => setFormData({ ...formData, noWO: e.target.value })}
              />
            </div>
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-1.5 ml-1">Penyulang (Feeder) *</label>
            <select className="w-full p-3.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:border-indigo-500" value={formData.feeder} onChange={handleFeederChange}>
              <option value="">{availableFeeders.length === 0 ? '-- Penyulang Tidak Ditemukan (Klik Muat Ulang) --' : '-- Pilih Feeder --'}</option>
              {availableFeeders.map(f => <option key={f.id} value={f.name}>{f.name}</option>)}
            </select>
          </div>
          <div className="space-y-2">
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-1.5 ml-1">Titik Awal *</label>
                <input
                  type="text"
                  readOnly={isTitikReadOnly}
                  className={`w-full p-3 border rounded-xl text-sm font-bold outline-none transition-all uppercase ${
                    isTitikReadOnly
                      ? 'bg-slate-200 border-slate-300 text-slate-600 cursor-not-allowed'
                      : 'bg-slate-50 border-slate-200 focus:border-indigo-500'
                  }`}
                  placeholder="Ex: LBS PASAR"
                  value={formData.titikAwal || ''}
                  onChange={e => !isTitikReadOnly && setFormData({ ...formData, titikAwal: e.target.value.toUpperCase() })}
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-1.5 ml-1">Titik Akhir *</label>
                <input
                  type="text"
                  readOnly={isTitikReadOnly}
                  className={`w-full p-3 border rounded-xl text-sm font-bold outline-none transition-all uppercase ${
                    isTitikReadOnly
                      ? 'bg-slate-200 border-slate-300 text-slate-600 cursor-not-allowed'
                      : 'bg-slate-50 border-slate-200 focus:border-indigo-500'
                  }`}
                  placeholder="Ex: T.120"
                  value={formData.titikAkhir || ''}
                  onChange={e => !isTitikReadOnly && setFormData({ ...formData, titikAkhir: e.target.value.toUpperCase() })}
                />
              </div>
            </div>
            {showTitikControls && (
              <div className="flex justify-end gap-2">
                {!isEditingTitik ? (
                  <button
                    type="button"
                    onClick={handleStartEditTitik}
                    className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all"
                  >
                    Ganti Titik
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={handleCancelEditTitik}
                      className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-600 border border-slate-200 rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all"
                    >
                      Batal
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmTitik}
                      className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[10px] font-bold uppercase tracking-wider transition-all"
                    >
                      Selesai
                    </button>
                  </>
                )}
              </div>
            )}
          </div>
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wide mb-1.5 ml-1">Alamat Detail *</label>
            <textarea rows={2} className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:border-indigo-500 resize-none" placeholder="Masukkan alamat atau patokan lokasi..." value={formData.alamat} onChange={e => setFormData({ ...formData, alamat: e.target.value })} />
          </div>
          <div className="pt-2 border-t border-slate-100">
            <div className="flex justify-between items-center mb-2">
              <label className="text-[11px] font-bold text-slate-500 uppercase tracking-wide">Koordinat Geotag</label>
              <div className="flex gap-4">
                <button 
                  type="button" 
                  onClick={() => setIsManualGeotag(!isManualGeotag)} 
                  className={`text-[9px] font-black uppercase tracking-widest transition-colors ${isManualGeotag ? 'text-indigo-600' : 'text-slate-400'}`}
                >
                  {isManualGeotag ? '⌨️ Mode Manual' : '⌨️ Input Manual'}
                </button>
                {!isManualGeotag && (
                  <button type="button" onClick={fetchLocation} disabled={isLocating} className="text-[9px] font-black uppercase tracking-widest text-indigo-600 disabled:opacity-50">
                    {isLocating ? 'Mencari...' : '🔄 Refresh GPS'}
                  </button>
                )}
              </div>
            </div>
            <div className="relative">
              <input 
                type="text" 
                className={`w-full p-3 rounded-xl text-xs font-mono transition-all border outline-none ${isManualGeotag ? 'bg-white border-indigo-400 focus:ring-2 focus:ring-indigo-100' : 'bg-slate-50 border-slate-200 text-slate-500'}`}
                value={isLocating ? "📍 Sedang mengambil lokasi..." : (formData.geotag || '')} 
                readOnly={!isManualGeotag}
                placeholder={isManualGeotag ? "Ketik Lat, Long (Contoh: -0.123, 100.456)" : "Klik Refresh GPS untuk koordinat"}
                onChange={e => isManualGeotag && setFormData({ ...formData, geotag: e.target.value })}
              />
              {isLocating && (
                <div className="absolute right-3 top-1/2 -translate-y-1/2">
                   <div className="animate-spin h-3 w-3 border-2 border-indigo-600 border-t-transparent rounded-full"></div>
                </div>
              )}
            </div>
          </div>
        </div>
        
        <div className="bg-white border-2 border-dashed border-slate-200 rounded-3xl p-4 min-h-[200px] flex flex-col items-center justify-center relative overflow-hidden shadow-sm">
          <input type="file" accept="image/*" className="hidden" ref={fileInputRef} onChange={handleFile} />
          {isCompressing ? (
             <div className="animate-spin h-8 w-8 border-4 border-indigo-600 border-t-transparent rounded-full"></div>
          ) : formData.fotoTemuan ? (
            <div className="w-full h-full relative">
              <img src={getDisplayImageUrl(formData.fotoTemuan)} className="w-full h-64 object-cover rounded-2xl" alt="Preview" />
              <button type="button" onClick={() => setFormData({ ...formData, fotoTemuan: '' })} className="absolute top-2 right-2 bg-slate-900/80 text-white w-8 h-8 rounded-lg flex items-center justify-center">✕</button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 w-full">
              <button type="button" onClick={() => openPicker('camera')} className="flex flex-col items-center p-6 bg-slate-50 rounded-2xl border border-slate-100">
                <span className="text-2xl mb-2">📷</span>
                <span className="text-[10px] font-bold text-slate-600 uppercase">Kamera</span>
              </button>
              <button type="button" onClick={() => openPicker('gallery')} className="flex flex-col items-center p-6 bg-slate-50 rounded-2xl border border-slate-100">
                <span className="text-2xl mb-2">🖼️</span>
                <span className="text-[10px] font-bold text-slate-600 uppercase">Galeri</span>
              </button>
            </div>
          )}
        </div>

        <div className="space-y-4 bg-white p-6 rounded-3xl border border-slate-200 shadow-sm">
          <div>
            <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wide ml-1 mb-2">Kategori Kelainan *</label>
            <select 
              className="w-full p-4 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:border-indigo-500" 
              value={formData.keterangan} 
              onChange={e => setFormData({ ...formData, keterangan: e.target.value })}
            >
              <option value="">-- Pilih Kelainan --</option>
              {filteredKeteranganList.map(k => <option key={k.id} value={k.text}>{k.text}</option>)}
            </select>
          </div>

          <div className="pt-4 border-t border-slate-100">
            <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wide ml-1 mb-3">Prioritas Temuan *</label>
            <div className="flex gap-6 justify-center">
              {[1, 2, 3].map((star) => (
                <button
                  key={star}
                  type="button"
                  onClick={() => setFormData({ ...formData, prioritas: star })}
                  className={`flex flex-col items-center gap-2 p-3 rounded-2xl transition-all duration-300 border ${formData.prioritas === star ? 'bg-indigo-50 border-indigo-200 shadow-inner' : 'bg-white border-transparent'}`}
                >
                  <div className="flex gap-0.5">
                    {Array.from({ length: star }).map((_, i) => (
                      <span key={i} className={`text-2xl ${formData.prioritas === star ? 'grayscale-0 scale-110 drop-shadow-[0_0_4px_rgba(234,179,8,0.3)]' : 'grayscale opacity-30'}`}>
                        ⭐
                      </span>
                    ))}
                  </div>
                  <span className={`text-[9px] font-black uppercase tracking-tighter ${formData.prioritas === star ? 'text-indigo-600' : 'text-slate-400'}`}>
                    Prioritas {star}
                  </span>
                </button>
              ))}
            </div>
            <p className="text-center text-[8px] text-slate-400 font-bold uppercase mt-4 tracking-widest italic">
              * Bintang 1 adalah prioritas tertinggi (Segera Eksekusi)
            </p>
          </div>

          <div className="pt-4 border-t border-slate-100">
            <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wide ml-1 mb-2">TEAM TUJUAN (Opsional)</label>
            <select 
              className="w-full p-4 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:border-indigo-500" 
              value={formData.Team_Tujuan || ''} 
              onChange={e => setFormData({ ...formData, Team_Tujuan: e.target.value })}
            >
              <option value="">-- Pilih Team Eksekusi Tujuan --</option>
              {availableTujuan.map(t => (
                <option key={t.id} value={t.name}>{t.name}</option>
              ))}
            </select>
          </div>

          <div className="pt-4 border-t border-slate-100">
            <label className="block text-[11px] font-bold text-slate-500 uppercase tracking-wide ml-1 mb-2">Catatan (Opsional)</label>
            <textarea 
              rows={3} 
              className="w-full p-4 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold outline-none focus:border-indigo-500 resize-none" 
              placeholder="Tambahkan catatan tambahan jika diperlukan..." 
              value={formData.catatan} 
              onChange={e => setFormData({ ...formData, catatan: e.target.value })} 
            />
          </div>
        </div>

        <button type="submit" disabled={isSubmitting || isCompressing} className={`w-full py-5 rounded-2xl shadow-xl font-bold uppercase tracking-[0.2em] text-xs transition-all ${isSubmitting || isCompressing ? 'bg-slate-300' : 'bg-slate-900 text-white hover:bg-slate-800'}`}>
          {isSubmitting ? '⏳ Menyimpan...' : initialData ? 'Update Laporan Temuan' : 'Simpan Laporan Temuan'}
        </button>
      </form>

      {editingImage && (
        <ImageEditor 
          imageUrl={editingImage}
          onSave={async (edited) => {
            setIsCompressing(true);
            setEditingImage(null);
            try {
              const compressed = await compressImage(edited);
              setFormData(p => ({ ...p, fotoTemuan: compressed }));
            } catch (err) {
              alert('Gagal memproses gambar.');
            } finally {
              setIsCompressing(false);
            }
          }}
          onCancel={() => setEditingImage(null)}
        />
      )}
    </div>
  );
};

export default InspeksiPage;