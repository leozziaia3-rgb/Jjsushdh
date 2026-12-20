import React, { useMemo, useState } from 'react';
import { STORY_NOTES, STORY_RELICS } from '../game/narrative/valleyStory';
import type { StoryHudState } from '../game/types';

interface JournalModalProps {
  open: boolean;
  story: StoryHudState;
  initialNoteId?: string | null;
  onClose: () => void;
}

export const JournalModal: React.FC<JournalModalProps> = ({
  open,
  story,
  initialNoteId,
  onClose,
}) => {
  const [tab, setTab] = useState<'mission' | 'notes'>('mission');
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(initialNoteId ?? null);

  const collectedNotes = useMemo(
    () => new Set(story.collectedNoteIds),
    [story.collectedNoteIds]
  );
  const collectedRelics = useMemo(
    () => new Set(story.collectedRelicIds),
    [story.collectedRelicIds]
  );

  if (!open) return null;

  const activeNote =
    STORY_NOTES.find((n) => n.id === (selectedNoteId ?? initialNoteId) && collectedNotes.has(n.id)) ??
    STORY_NOTES.find((n) => collectedNotes.has(n.id)) ??
    null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Diario de campo"
      data-testid="journal-modal"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 sm:p-6 pointer-events-auto"
      style={{ background: 'rgba(6, 8, 12, 0.80)' }}
      onPointerDown={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="w-full max-w-[540px] max-h-[82vh] flex flex-col rounded-sm text-[#e8e1d3] overflow-hidden"
        style={{
          background: '#111419',
          border: '1px solid rgba(226, 180, 109, 0.30)',
          boxShadow: '0 24px 68px rgba(0,0,0,0.88)',
        }}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-[#e6e2d8]/12">
          <div>
            <p className="text-[10px] tracking-[0.22em] uppercase text-[#e2b46d] font-mono-num">
              {story.chapterTitle}
            </p>
            <h2 className="font-display text-lg sm:text-xl tracking-[0.1em] text-[#f2ece0]">
              Diario del Valle
            </h2>
          </div>
          <button
            type="button"
            aria-label="Cerrar diario"
            onClick={onClose}
            className="w-9 h-9 rounded-sm flex items-center justify-center border border-[#e6e2d8]/20 text-[#dcd5c6] hover:bg-white/5 cursor-pointer"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="1.8">
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        </div>

        {/* Tab Bar */}
        <div className="flex border-b border-[#e6e2d8]/12 text-xs tracking-[0.14em] uppercase">
          <button
            type="button"
            onClick={() => setTab('mission')}
            className={`flex-1 py-2.5 cursor-pointer transition-colors ${
              tab === 'mission'
                ? 'text-[#f2ece0] border-b-2 border-[#e2b46d] bg-white/[0.03]'
                : 'text-[#9e978b] hover:text-[#dcd5c6]'
            }`}
          >
            Expedición ({story.relicsFound}/{story.relicsTotal})
          </button>
          <button
            type="button"
            onClick={() => setTab('notes')}
            className={`flex-1 py-2.5 cursor-pointer transition-colors ${
              tab === 'notes'
                ? 'text-[#f2ece0] border-b-2 border-[#e2b46d] bg-white/[0.03]'
                : 'text-[#9e978b] hover:text-[#dcd5c6]'
            }`}
          >
            Notas ({story.notesFound}/{story.notesTotal})
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto flex-1 space-y-4 text-sm">
          {tab === 'mission' ? (
            <>
              <div className="p-3.5 rounded-sm bg-black/30 border border-[#e6e2d8]/12">
                <p className="text-[11px] uppercase tracking-[0.16em] text-[#e2b46d] mb-1">
                  Objetivo actual
                </p>
                <p className="text-[#eee8da] text-[13px] leading-relaxed">
                  {story.objectiveText}
                </p>
              </div>

              <div className="space-y-2.5">
                {STORY_RELICS.map((relic) => {
                  const found = collectedRelics.has(relic.id);
                  const locked = relic.act === 3 && story.act < 3 && !found;
                  return (
                    <div
                      key={relic.id}
                      className="p-3 rounded-sm border flex items-start gap-3"
                      style={{
                        background: found ? 'rgba(103,181,168,0.08)' : 'rgba(255,255,255,0.02)',
                        borderColor: found ? 'rgba(103,181,168,0.32)' : 'rgba(230,226,216,0.12)',
                      }}
                    >
                      <span
                        className="mt-1 w-2.5 h-2.5 rotate-45 shrink-0"
                        style={{
                          background: found ? '#67b5a8' : locked ? 'rgba(158,151,139,0.4)' : '#e2b46d',
                        }}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className={`font-medium text-[13px] ${found ? 'text-[#a8dfd5]' : locked ? 'text-[#8e887d]' : 'text-[#efe9db]'}`}>
                            {locked ? 'Sello del Norte (Bloqueado)' : relic.title}
                          </span>
                          <span className="text-[10px] uppercase tracking-wider text-[#a9a295] shrink-0">
                            {found ? 'Hallado' : locked ? 'Cap. III' : relic.locationName}
                          </span>
                        </div>
                        <p className="text-xs text-[#bdb6a8] mt-1 leading-relaxed">
                          {locked
                            ? 'Recupera las tres reliquias de los confines del valle para revelar su ubicación.'
                            : relic.summary}
                        </p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : activeNote ? (
            <div className="grid sm:grid-cols-[175px_1fr] gap-4">
              <div className="flex sm:flex-col gap-1.5 overflow-x-auto sm:overflow-x-visible pb-1 sm:pb-0">
                {STORY_NOTES.filter((n) => collectedNotes.has(n.id)).map((note) => {
                  const isSel = note.id === activeNote.id;
                  return (
                    <button
                      key={note.id}
                      type="button"
                      onClick={() => setSelectedNoteId(note.id)}
                      className={`text-left px-3 py-2 rounded-sm border text-xs shrink-0 sm:shrink cursor-pointer transition-colors ${
                        isSel
                          ? 'bg-[#e2b46d]/12 border-[#e2b46d]/45 text-[#f2ece0]'
                          : 'bg-white/[0.02] border-[#e6e2d8]/12 text-[#b8b0a1] hover:text-[#eae3d5]'
                      }`}
                    >
                      <div className="font-medium truncate max-w-[150px]">{note.title}</div>
                      <div className="text-[10px] text-[#8f887d] mt-0.5 truncate">{note.locationName}</div>
                    </button>
                  );
                })}
              </div>

              <article
                className="p-4 rounded-sm border border-[#d8be90]/25 text-[#221c15]"
                style={{
                  background: 'linear-gradient(180deg, #d7c8ab 0%, #c8b694 100%)',
                  boxShadow: 'inset 0 0 28px rgba(72, 54, 30, 0.25)',
                }}
              >
                <div className="flex items-center justify-between text-[10px] uppercase tracking-[0.14em] text-[#5e4c36] mb-1">
                  <span>{activeNote.isTape ? 'Transcripción de cinta' : 'Nota de campo'}</span>
                  <span>{activeNote.date}</span>
                </div>
                <h3 className="font-display text-base font-bold text-[#1e1710] mb-1">
                  {activeNote.title}
                </h3>
                <p className="text-[11px] italic text-[#4d3d29] mb-3 border-b border-[#4d3d29]/25 pb-2">
                  {activeNote.author} — {activeNote.locationName}
                </p>
                <p className="text-[13px] leading-relaxed font-serif text-[#261f16]">
                  {activeNote.body}
                </p>
              </article>
            </div>
          ) : (
            <div className="py-10 text-center text-xs text-[#9e978b] space-y-2">
              <p>Aún no has recuperado ninguna nota o grabación.</p>
              <p className="text-[#c5bcae]">
                Busca el primer documento en el Cruce del Valle o dentro de las cabañas cercanas.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
