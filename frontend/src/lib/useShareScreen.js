import { useEffect, useRef, useState } from 'react';
import api from './api';

// Shares the teacher's own screen with a class: a picture every 2 seconds.
const EVERY_MS = 2000;

export default function useShareScreen(classId) {
  const [sharing, setSharing] = useState(false);
  const [error, setError] = useState(null);
  const stream = useRef(null);
  const timer = useRef(null);

  const stop = () => {
    clearInterval(timer.current);
    if (!stream.current) return;
    stream.current.getTracks().forEach(t => t.stop());
    stream.current = null;
    setSharing(false);
    api.post(`/live-view/class-broadcast/${classId}/end`).catch(() => {});
  };
  // Leaving the page ends it, so students don't keep an old picture.
  const latestStop = useRef(stop);
  useEffect(() => { latestStop.current = stop; });
  useEffect(() => () => latestStop.current(), []);

  const start = async () => {
    setError(null);
    try {
      stream.current = await navigator.mediaDevices.getDisplayMedia({ video: true });
      stream.current.getVideoTracks()[0].addEventListener('ended', () => latestStop.current()); // the browser's own Stop button
      const video = document.createElement('video');
      video.srcObject = stream.current;
      await video.play();
      const canvas = document.createElement('canvas');
      await api.post(`/live-view/class-broadcast/${classId}/start`);
      const send = () => {
        if (!video.videoWidth) return;
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        canvas.getContext('2d').drawImage(video, 0, 0);
        api.post(`/live-view/class-broadcast/${classId}/frame`, { data_url: canvas.toDataURL('image/jpeg', 0.6) }).catch(() => {});
      };
      send();
      timer.current = setInterval(send, EVERY_MS);
      setSharing(true);
    } catch (e) {
      stream.current?.getTracks().forEach(t => t.stop());
      stream.current = null;
      // Cancel in the browser's own window isn't an error.
      if (e.name !== 'NotAllowedError') setError(e.message || 'Your screen could not be shared');
    }
  };
  return { sharing, error, start, stop, clearError: () => setError(null) };
}
