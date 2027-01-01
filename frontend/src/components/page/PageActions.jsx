import { useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';

// Buttons of one tab, shown at the top of the page, after the ones PageHeader
// has itself. So the main button is in the same place on every page.
export default function PageActions({ children }) {
  const [slot, setSlot] = useState(null);
  useLayoutEffect(() => setSlot(document.getElementById('page-actions')), []);
  return slot && createPortal(children, slot);
}
