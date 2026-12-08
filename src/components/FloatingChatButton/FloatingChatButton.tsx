'use client';

import { useState } from 'react';
import ChatWindow from '@/components/ChatWindow/ChatWindow';
import Icon from '@/components/editorial/Icon';

interface FloatingChatButtonProps {
  recipeId?: string;
  recipeName?: string;
  subscriptionStatus?: 'free' | 'paid';
}

export default function FloatingChatButton({ recipeId, recipeName, subscriptionStatus = 'free' }: FloatingChatButtonProps) {
  const [chatOpen, setChatOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setChatOpen(true)}
        className="fixed bottom-24 right-4 flex h-14 w-14 items-center justify-center rounded-full shadow-lg"
        style={{ background: '#E8640C' }}
        aria-label="Chat kholiye"
      >
        <Icon name="chat" size={26} color="#fff" />
      </button>

      <ChatWindow
        isOpen={chatOpen}
        onClose={() => setChatOpen(false)}
        recipeId={recipeId}
        recipeName={recipeName}
        subscriptionStatus={subscriptionStatus}
      />
    </>
  );
}
