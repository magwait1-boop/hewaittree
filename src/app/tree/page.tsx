import FamilyTreeClient from '../components/FamilyTreeClient';

// Direct and shared links can render the toolbar before client hydration.
export default function TreePage() {
  return <FamilyTreeClient initialTree />;
}
