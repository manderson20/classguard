import { useCallback, useEffect, useRef, useState } from 'react';
import { useSocket } from '../contexts/SocketContext';
import api from './api';
import { tell } from './ask';

const NONE = [];

// What the teacher wrote on the open slide, kept up to date as they write.
// saved: { version, items } as the server gave it. reload reads it again after a
// message was missed. write(items) is for the teacher's page.
export default function useInk(sessionId, pageId, saved, reload) {
  const { socket } = useSocket();
  const [items, setItems] = useState(NONE);
  const page = useRef(null); // server: what it has. mine: what it doesn't have yet.

  useEffect(() => {
    page.current = { id: pageId, version: -1, server: NONE, mine: null, sending: false };
    setItems(NONE);
  }, [sessionId, pageId]);

  const take = useCallback((now, ink) => {
    if (!ink || ink.version <= now.version) return;
    now.version = ink.version;
    now.server = ink.items;
    if (!now.mine && now === page.current) setItems(ink.items);
  }, []);

  useEffect(() => { take(page.current, saved); }, [saved, pageId, take]);

  useEffect(() => {
    if (!socket) return;
    const onInk = ({ pageId: id, version, keep, items: added }) => {
      const now = page.current;
      if (id !== now.id || version <= now.version) return;
      if (version === now.version + 1) take(now, { version, items: [...now.server.slice(0, keep), ...added] });
      else reload();
    };
    socket.on('classpulse:ink', onInk);
    return () => socket.off('classpulse:ink', onInk);
  }, [socket, take, reload]);

  const write = async next => {
    const now = page.current;
    now.mine = next;
    setItems(next);
    if (now.sending) return;
    now.sending = true;
    while (now.mine) {
      const sent = now.mine;
      let keep = 0;
      while (keep < sent.length && sent[keep] === now.server[keep]) keep += 1;
      const { version } = now;
      try {
        await api.put(`/classpulse/sessions/${sessionId}/ink`, { page_id: now.id, version, keep, items: sent.slice(keep) });
        if (now.version <= version + 1) { now.version = version + 1; now.server = sent; }
        if (now.mine === sent) now.mine = null;
      } catch (e) {
        if (e.status === 409) { // written on another device too: put the new lines on top of that
          const added = now.mine.slice(keep);
          take(now, e.ink);
          now.mine = [...now.server, ...added];
        } else {
          now.mine = null;
          tell('Your writing wasn’t sent', e.message);
        }
      }
      if (!now.mine && now === page.current) setItems(now.server);
    }
    now.sending = false;
  };

  return [items, write];
}
