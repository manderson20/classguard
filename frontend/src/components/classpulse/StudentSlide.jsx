import { ON_SLIDE } from '../../lib/pulseKinds';
import { QuestionCard } from './QuestionRenderers';
import { Icon } from '@mdi/react';
import { mdiTimerOutline } from '@mdi/js';
import useTimeLeft, { clock } from '../../lib/useTimeLeft';
import SlideBox, { Drawing, useSlidePicture } from './SlideBox';

// One slide with its questions, as students see it. Drawing and dragging happen on
// the slide itself. Other answers are beside it, or below it on a small screen.
export default function StudentSlide({ page, ink, submitted, drafts, onSubmit }) {
  const { seconds, closed } = useTimeLeft(page.run);
  const picture = useSlidePicture(page);
  const shown = page.image_url ? picture : null;
  const questions = page.questions || [];
  const onSlide = questions.some(q => ON_SLIDE.includes(q.question_type) && !q.turned_off);
  // Without a picture, the teacher writes on a white sheet
  const showPicture = (page.image_url || ink.length > 0) && !onSlide;
  const text = page.body || page.student_instructions;
  const showSlide = showPicture || text || !page.image_url;
  const beside = showPicture && questions.length > 0;
  const alt = page.title || 'Slide';

  const slide = showPicture && <SlideBox picture={shown} alt={alt}>{height => <Drawing items={ink} height={height} />}</SlideBox>;

  return (
    <div className="@container">
    {seconds && questions.length > 0 && (
      <p role="timer" className={`sticky top-18 z-10 mx-auto mb-3 w-fit flex items-center gap-2 rounded-full border-2 bg-white px-5 py-1.5 text-2xl font-bold tabular-nums shadow-sm ${seconds <= 10 ? 'border-red-600 text-red-700' : 'border-slate-300 text-slate-900'}`}>
        <Icon path={mdiTimerOutline} size={1.1} />{clock(seconds)}
      </p>
    )}
    <div className={`mx-auto w-full grid gap-4 items-start ${beside ? 'max-w-6xl @5xl:grid-cols-[3fr_2fr]' : onSlide || showPicture ? 'max-w-4xl' : 'max-w-2xl'}`}>
      {showSlide && (
        <section className="card overflow-hidden">
          {page.image_url && slide}
          {(text || !page.image_url) && (
            <div className="p-4 sm:p-5 space-y-3">
              {!page.image_url && <h2 className="text-2xl font-bold text-slate-900 leading-snug">{page.title || 'Look at the Board'}</h2>}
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
            <QuestionCard key={`${q.id}-${q.my_answer ? 1 : 0}`} question={q} picture={shown} alt={alt} ink={ink} submitted={!!submitted[q.id]} closed={closed} drafts={drafts} onSubmit={onSubmit} />
          ))}
        </div>
      )}
    </div>
    </div>
  );
}
