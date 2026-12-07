'use client';

import { useState, useEffect } from 'react';
import { speakText, stopSpeaking, isTTSSupported } from '@/lib/tts';
import Icon from '@/components/editorial/Icon';

interface TTSButtonProps {
  text: string;
}

export default function TTSButton({ text }: TTSButtonProps) {
  const [speaking, setSpeaking] = useState(false);
  // Render the button on both server and client (avoids hydration mismatch);
  // hide it after mount only if the browser truly lacks speechSynthesis.
  const [supported, setSupported] = useState(true);

  useEffect(() => {
    setSupported(isTTSSupported());
  }, []);

  // Leaving the page (unmount) must silence Arti — speech otherwise keeps
  // reading the old recipe over the next screen.
  useEffect(() => () => stopSpeaking(), []);

  if (!supported) return null;

  function handleToggle() {
    if (speaking) {
      stopSpeaking();
      setSpeaking(false);
      return;
    }
    speakText(text, {
      onend: () => setSpeaking(false),
      onerror: () => setSpeaking(false),
    });
    setSpeaking(true);
  }

  return (
    <button
      type="button"
      onClick={handleToggle}
      className="tap-spring flex h-12 items-center gap-2 rounded-full border border-border bg-card px-4 text-[14px] font-medium text-foreground active:bg-primary-light"
    >
      <Icon name={speaking ? 'stop' : 'speaker'} size={18} color="var(--hero-dk)" />
      {speaking ? 'Band karein' : 'Suniye'}
    </button>
  );
}
