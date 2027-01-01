import { Link } from 'react-router';

// Link to the help article that holds the steps and background for a page,
// so the page itself only needs one short line. `to` is the article's slug.
export default function InstructionsLink({ to }) {
  return <Link to={`/help/${to}`} className="text-primary-700 hover:underline whitespace-nowrap">Instructions</Link>;
}
