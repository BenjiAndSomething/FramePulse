import React, { useState } from 'react';
import { FileUp, X } from 'lucide-react';
import type { GameSession } from '../types/telemetry';
import { computeSessionStats, parseTelemetryLog } from '../utils/metrics';

interface ImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImportSession: (session: GameSession) => void;
}

const SAMPLE_CSV_SNIPPET = `TimeInSeconds,MsBetweenPresents
0.000,7.14
0.007,7.25
0.014,8.10
0.022,19.80
0.042,7.40
0.049,7.12
0.056,6.95
0.063,11.20
0.074,7.30
0.081,7.05`;

export const ImportModal: React.FC<ImportModalProps> = ({
  isOpen,
  onClose,
  onImportSession,
}) => {
  const [rawText, setRawText] = useState('');
  const [fileName, setFileName] = useState('');
  const [gameTitle, setGameTitle] = useState('');
  const [presetLabel, setPresetLabel] = useState('Log Importato');
  const [resolution, setResolution] = useState('2560×1440');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    setFileName(file.name);
    const text = await file.text();
    setRawText(text);
    if (!gameTitle) {
      setGameTitle(file.name.replace(/\.(csv|json|hml|txt|log)$/i, ''));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);

    try {
      const parsed = parseTelemetryLog(rawText, fileName || 'session.csv');
      const finalTitle = gameTitle.trim() || parsed.suggestedTitle;
      const stats = computeSessionStats(parsed.samples);

      const newSession: GameSession = {
        id: `import-${Date.now()}`,
        gameTitle: finalTitle,
        presetLabel: `${presetLabel.trim() || 'Log'} · ${parsed.detectedFormat}`,
        resolution,
        createdAt: new Date().toISOString(),
        source: 'imported-csv',
        samples: parsed.samples,
        stats,
      };

      onImportSession(newSession);
      setRawText('');
      setFileName('');
      setGameTitle('');
      onClose();
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Errore durante la lettura del log.'
      );
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="import-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
    >
      <div className="w-full max-w-xl rounded-lg border border-slate-800 bg-[#0F141E] p-6">
        <div className="flex items-start justify-between gap-4 border-b border-slate-800 pb-4">
          <div>
            <h2 id="import-modal-title" className="text-base font-semibold text-slate-100">
              Importa Log Telemetria (CSV / JSON)
            </h2>
            <p className="mt-1 text-xs text-slate-400">
              Compatibile con PresentMon, MSI Afterburner / RTSS, CapFrameX, MangoHud e CSV generici.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Chiudi finestra di importazione"
            className="rounded p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="import-game-title"
                className="block text-xs font-medium text-slate-300 mb-1"
              >
                Titolo Gioco
              </label>
              <input
                id="import-game-title"
                type="text"
                value={gameTitle}
                onChange={(e) => setGameTitle(e.target.value)}
                placeholder="Es. Starfield"
                className="w-full rounded-md border border-slate-800 bg-[#07090E] px-3 py-1.5 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="import-resolution"
                className="block text-xs font-medium text-slate-300 mb-1"
              >
                Risoluzione
              </label>
              <select
                id="import-resolution"
                value={resolution}
                onChange={(e) => setResolution(e.target.value)}
                className="w-full rounded-md border border-slate-800 bg-[#07090E] px-3 py-1.5 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
              >
                <option value="1920×1080">1920×1080</option>
                <option value="2560×1440">2560×1440</option>
                <option value="3440×1440">3440×1440</option>
                <option value="3840×2160">3840×2160</option>
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor="import-preset"
              className="block text-xs font-medium text-slate-300 mb-1"
            >
              Note / Impostazioni Grafiche
            </label>
            <input
              id="import-preset"
              type="text"
              value={presetLabel}
              onChange={(e) => setPresetLabel(e.target.value)}
              className="w-full rounded-md border border-slate-800 bg-[#07090E] px-3 py-1.5 text-sm text-slate-100 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label
                htmlFor="import-file-input"
                className="text-xs font-medium text-slate-300"
              >
                Carica File o Incolla Dati CSV / JSON
              </label>
              <button
                type="button"
                onClick={() => {
                  setRawText(SAMPLE_CSV_SNIPPET);
                  setFileName('presentmon_test.csv');
                  if (!gameTitle) setGameTitle('Benchmark PresentMon');
                  setErrorMsg(null);
                }}
                className="text-xs text-cyan-400 hover:text-cyan-300 hover:underline"
              >
                Inserisci CSV di esempio
              </button>
            </div>

            <label
              htmlFor="import-file-input"
              className="mb-2 flex cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-slate-700 bg-[#07090E] px-4 py-3 text-xs text-slate-300 hover:border-cyan-500/60 hover:text-cyan-300 transition-colors"
            >
              <FileUp className="h-4 w-4" aria-hidden="true" />
              <span>
                {fileName ? `File selezionato: ${fileName}` : 'Scegli un file .csv o .json dal disco'}
              </span>
              <input
                id="import-file-input"
                type="file"
                accept=".csv,.json,.txt,.log,.hml"
                onChange={handleFileUpload}
                className="sr-only"
              />
            </label>

            <textarea
              id="import-raw-textarea"
              aria-label="Contenuto CSV o JSON"
              rows={5}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="Incolla qui righe CSV (es. TimeInSeconds,MsBetweenPresents) oppure un export CapFrameX JSON..."
              className="w-full rounded-md border border-slate-800 bg-[#07090E] p-3 font-mono text-xs text-slate-200 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none"
            />
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs text-rose-200"
            >
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-md border border-slate-700 bg-[#07090E] px-4 py-2 text-xs font-medium text-slate-300 hover:text-white"
            >
              Annulla
            </button>
            <button
              type="submit"
              className="rounded-md bg-cyan-500 px-4 py-2 text-xs font-semibold text-slate-950 hover:bg-cyan-400"
            >
              Analizza e Salva Sessione
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
