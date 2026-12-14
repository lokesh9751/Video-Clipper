import { useState } from 'react';
import { Captions, Palette, Sparkles, Subtitles } from 'lucide-react';
import { AiClipsPanel } from '@/components/ai/AiClipsPanel';
import { CaptionsPanel } from '@/components/captions/CaptionsPanel';
import { CaptionStyleControls } from '@/components/captions/CaptionStyleControls';
import { getActiveCaption } from '@/utils/captions';
import { DEFAULT_CAPTION_SYNC } from '@/utils/captionStyles';

export function AiFeaturesPanel({
  activeSubTab = 'clips',
  onChangeSubTab,
  // AI Clips props
  assets,
  activeAssetId,
  timelineClips,
  onReviewHighlight,
  onAddHighlight,
  onAddAllHighlights,
  // Captions props
  project,
  timelineTime,
  selectedCaptionId,
  showCaptions,
  captionSync = DEFAULT_CAPTION_SYNC,
  onChangeCaptionSync,
  onToggleShowCaptions,
  onSelectCaption,
  onSeek,
  onReplaceCaptions,
  onUpdateCaption,
  onAddCaption,
  onDeleteCaption,
  onPatchCaptionStyle,
  onResetCaptionStyleOverride,
}) {
  const [captionView, setCaptionView] = useState('transcript');

  const captions = Array.isArray(project.captions) ? project.captions : [];
  const targetCaption =
    captions.find((c) => c.id === selectedCaptionId) ||
    getActiveCaption(captions, timelineTime) ||
    null;

  return (
    <div className="h-full flex flex-col min-h-0">
      {/* Primary AI Features Segmented Switcher */}
      <div className="p-2.5 border-b border-border-subtle shrink-0">
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-canvas border border-border-subtle">
          <button
            type="button"
            onClick={() => onChangeSubTab('clips')}
            className={`h-7.5 rounded-lg text-[12px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              activeSubTab === 'clips'
                ? 'bg-white text-[#09090b] font-semibold'
                : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            <Sparkles size={13} strokeWidth={1.9} />
            AI Clips
          </button>

          <button
            type="button"
            onClick={() => onChangeSubTab('captions')}
            className={`h-7.5 rounded-lg text-[12px] font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
              activeSubTab === 'captions'
                ? 'bg-white text-[#09090b] font-semibold'
                : 'text-text-secondary hover:text-text-primary'
            }`}
          >
            <Captions size={13} strokeWidth={1.9} />
            AI Captions
          </button>
        </div>

        {activeSubTab === 'captions' && (
          <div className="grid grid-cols-2 gap-1 mt-2">
            <button
              type="button"
              onClick={() => setCaptionView('transcript')}
              className={`h-7 rounded-lg text-[11px] font-medium border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                captionView === 'transcript'
                  ? 'bg-elevated text-white border-white/20'
                  : 'bg-transparent text-text-secondary border-transparent hover:bg-white/[0.04]'
              }`}
            >
              <Subtitles size={12} />
              Transcript
            </button>

            <button
              type="button"
              onClick={() => setCaptionView('style')}
              className={`h-7 rounded-lg text-[11px] font-medium border flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                captionView === 'style'
                  ? 'bg-elevated text-white border-white/20'
                  : 'bg-transparent text-text-secondary border-transparent hover:bg-white/[0.04]'
              }`}
            >
              <Palette size={12} />
              Templates &amp; Style
            </button>
          </div>
        )}
      </div>

      {/* Body */}
      <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
        {activeSubTab === 'clips' ? (
          <AiClipsPanel
            assets={assets}
            activeAssetId={activeAssetId}
            timelineClips={timelineClips}
            onReviewHighlight={onReviewHighlight}
            onAddHighlight={onAddHighlight}
            onAddAllHighlights={onAddAllHighlights}
          />
        ) : captionView === 'style' ? (
          <CaptionStyleControls
            settings={project.settings}
            targetCaption={targetCaption}
            captionSync={captionSync}
            onChangeCaptionSync={onChangeCaptionSync}
            onPatchCaptionStyle={onPatchCaptionStyle}
            onResetCaptionStyleOverride={onResetCaptionStyleOverride}
          />
        ) : (
          <CaptionsPanel
            project={project}
            timelineTime={timelineTime}
            selectedCaptionId={selectedCaptionId}
            showCaptions={showCaptions}
            onToggleShowCaptions={onToggleShowCaptions}
            onSelectCaption={onSelectCaption}
            onSeek={onSeek}
            onReplaceCaptions={onReplaceCaptions}
            onUpdateCaption={onUpdateCaption}
            onAddCaption={onAddCaption}
            onDeleteCaption={onDeleteCaption}
          />
        )}
      </div>
    </div>
  );
}