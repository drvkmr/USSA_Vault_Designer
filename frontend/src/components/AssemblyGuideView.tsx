import React, { useEffect, useState } from 'react';
import { BookOpen, CheckCircle2, Maximize2, X } from 'lucide-react';
import { PlanResponse } from '../types/vault';

interface AssemblyGuideViewProps {
  plan: PlanResponse | null;
}

export const AssemblyGuideView: React.FC<AssemblyGuideViewProps> = ({ plan }) => {
  const [doneTasks, setDoneTasks] = useState<Record<string, boolean>>({});
  const [zoomPage, setZoomPage] = useState<number | null>(null);

  useEffect(() => {
    if (zoomPage === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomPage(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [zoomPage]);

  const steps = plan?.assemblySteps ?? [];

  const toggleTask = (id: string) => setDoneTasks((prev) => ({ ...prev, [id]: !prev[id] }));

  return (
    <div className="flex-1 overflow-y-auto p-4 md:p-6 space-y-5 bg-zinc-950">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-base font-bold text-zinc-100 flex items-center gap-2">
            <BookOpen className="w-4 h-4 text-[#E8742F]" />
            Build-Specific Assembly Guide
          </h2>
          <p className="text-xs text-zinc-400">
            Filtered to the exact modules & modifications in your design, paired with official USSA manual diagrams.
          </p>
        </div>
      </div>

      <div className="space-y-4">
        {steps.map((sec, sIdx) => (
          <div key={sec.id} className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-zinc-800 pb-2">
              <div className="text-sm font-bold text-zinc-100">
                {sIdx + 1}. {sec.title}
              </div>
              <span className="text-[11px] font-mono text-zinc-500">
                Manual p.{sec.manualPages[0]}–{sec.manualPages[sec.manualPages.length - 1]}
              </span>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Interactive Checklist */}
              <div className="space-y-2">
                {sec.tasks.map((task, tIdx) => {
                  const tk = `${sec.id}-${tIdx}`;
                  const checked = !!doneTasks[tk];
                  return (
                    <label
                      key={tk}
                      className={`flex items-start gap-2.5 p-2.5 rounded-lg border cursor-pointer text-xs transition ${
                        checked
                          ? 'bg-emerald-950/30 border-emerald-800/50 text-zinc-400 line-through'
                          : 'bg-zinc-950/70 border-zinc-800 text-zinc-200 hover:border-zinc-700'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleTask(tk)}
                        className="mt-0.5 accent-[#E8742F]"
                      />
                      <span>{task}</span>
                    </label>
                  );
                })}
              </div>

              {/* Official USSA Manual Page Renders */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {sec.manualPages.map((pg) => (
                  <button
                    key={pg}
                    onClick={() => setZoomPage(pg)}
                    className="group relative rounded-lg overflow-hidden border border-zinc-800 hover:border-[#E8742F] bg-zinc-950 aspect-square"
                    title={`Open Manual Page ${pg}`}
                  >
                    <img
                      src={`/api/manual/page/${pg}`}
                      alt={`Manual page ${pg}`}
                      loading="lazy"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-black/0 group-hover:bg-black/30 transition flex items-end justify-between p-1.5">
                      <span className="text-[10px] font-mono bg-zinc-950/85 text-zinc-200 px-1.5 py-0.5 rounded">
                        p.{pg}
                      </span>
                      <Maximize2 className="w-3.5 h-3.5 text-white opacity-0 group-hover:opacity-100" />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        ))}
      </div>

      {zoomPage !== null && (
        <div
          className="fixed inset-0 z-[100] bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setZoomPage(null)}
        >
          <div
            className="bg-zinc-900 border border-zinc-700 rounded-xl max-w-3xl w-full p-3 space-y-2"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-zinc-200">Official USSA Manual — Page {zoomPage}</span>
              <button onClick={() => setZoomPage(null)} className="text-zinc-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={`/api/manual/page/${zoomPage}`}
              alt={`Manual page ${zoomPage}`}
              className="w-full rounded-lg border border-zinc-800"
            />
          </div>
        </div>
      )}
    </div>
  );
};
