import { ON_SLIDE } from '../../lib/pulseKinds';
import { QuestionCard } from './QuestionRenderers';
import { Icon } from '@mdi/react';
import { mdiMonitor, mdiTimerOutline } from '@mdi/js';
import useTimeLeft, { clock } from '../../lib/useTimeLeft';
import StudentVideo from './StudentVideo';
import { VideoOff } from './VideoPlayer';
import SlideExtras from './SlideExtras';
import SlideBox, { Drawing, useSlidePicture } from './SlideBox';

// One slide with its questions, as students see it. Drawing and dragging happen on
// the slide itself. Other answers are beside it, or below it on a small screen.
export default function StudentSlide({ page, ink, submitted, drafts, sessionId, onSubmit }) {
  const { seconds, closed } = useTimeLeft(page.run);
  const picture = useSlidePicture(page);
  const shown = page.image_url ? picture : null;
  const questions = page.questions || [];
  const onSlide = questions.some(q => ON_SLIDE.includes(q.question_type) && !q.turned_off);
  // Without a picture, the teacher writes on a white sheet
  const showPicture = (page.image_url || ink.length > 0) && !onSlide;
  const { video } = page;
  const ownVideo = video && !video.together && video.options && !video.off;
  const text = page.body || page.student_instructions;
  const showSlide = video ? !ownVideo && !questions.length : showPicture || text || !page.image_url;
  const beside = showPicture && questions.length > 0;
  const alt = page.title || 'Slide';
  const cards = { picture: shown, alt, ink, closed, drafts, onSubmit };

  const slide = showPicture && <SlideBox picture={shown} alt={alt}>{height => <Drawing items={ink} height={height} />}</SlideBox>;

  if (ownVideo) return <StudentVideo page={page} sessionId={sessionId} submitted={submitted} cards={cards} />;

  return (
    <div className="@container">
    {seconds && questions.length > 0 && (
      <p role="timer" className={`sticky top-18 z-10 mx-auto mb-3 w-fit flex items-center gap-2 rounded-full border-2 bg-white px-5 py-1.5 text-2xl font-bold tabular-nums shadow-sm ${seconds <= 10 ? 'border-red-600 text-red-700' : 'border-slate-300 text-slate-900'}`}>
        <Icon path={mdiTimerOutline} size={1.1} />{clock(seconds)}
      </p>
    )}
    <SlideExtras page={page} className="card px-4 py-3 mb-4 mx-auto max-w-4xl" />
    <div className={`mx-auto w-full grid gap-4 items-start ${beside ? 'max-w-6xl @5xl:grid-cols-[3fr_2fr]' : onSlide || showPicture ? 'max-w-4xl' : 'max-w-2xl'}`}>
      {showSlide && (
        <section className="card overflow-hidden">
          {page.image_url && slide}
          {(text || !page.image_url) && (
            <div className="p-4 sm:p-5 space-y-3">
              {video?.off ? <VideoOff /> : video?.together && <Icon path={mdiMonitor} size={2} className="text-primary-700" />}
              {!page.image_url && <h2 className="text-2xl font-bold text-slate-900 leading-snug">{video?.together ? 'Watch the Video on the Class Screen' : page.title || 'Look at the Board'}</h2>}
              {video?.together && <p className="text-slate-700">Questions open here when the video stops.</p>}
              {page.body && <p className="text-base text-slate-800 leading-relaxed whitespace-pre-wrap">{page.body}</p>}
              {page.student_instructions && <p className="rounded-xl bg-amber-50 border border-amber-200 px-4 py-3 text-amber-900 whitespace-pre-wrap">{page.student_instructions}</p>}
            </div>
          )}
          {!page.image_url && slide}
        </section>
      )}
      {questions.length > 0 && (
        <div className="space-y-4 min-w-0">
          {questions.map(q => (
            <QuestionCard key={q.max_tries ? q.id : `${q.id}-${q.my_answer ? 1 : 0}`} question={q} {...cards} submitted={!!submitted[q.id]} number={video?.number ? `Question ${video.number} of ${video.of}` : null} />
          ))}
        </div>
      )}
    </div>
    </div>
  );
}
