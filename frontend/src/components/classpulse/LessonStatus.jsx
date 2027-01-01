import Status from '../page/Status';

const KINDS = { draft: ['wait', 'Draft'], published: ['good', 'Published'], archived: ['off', 'Archived'] };

export default function LessonStatus({ status }) {
  const [kind, name] = KINDS[status] || KINDS.draft;
  return <Status kind={kind}>{name}</Status>;
}
