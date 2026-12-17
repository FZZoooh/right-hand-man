import { useCallback, useState } from 'react';
import { ConfirmDialog } from '@/components/ConfirmDialog';
import { IconDelete } from '@/components/icons';
import type { ConversationMeta } from '@/lib/chat';
import { t } from '@/lib/i18n';
import { fmtTime } from './messages';

interface HistoryPanelProps {
  conversations: ConversationMeta[];
  conversationId: string | null;
  busy: boolean;
  onOpen: (id: string) => void;
  onDelete: (id: string) => void;
}

export function HistoryPanel({ conversations, conversationId, busy, onOpen, onDelete }: HistoryPanelProps) {
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const closeDelete = useCallback(() => setPendingDelete(null), []);

  const confirmDelete = () => {
    if (pendingDelete === null || busy) return;
    onDelete(pendingDelete);
    closeDelete();
  };

  return (
    <>
      <section className="history-view">
        <div className="view-head">
          <span className="view-head-title">{t('history.hint')}</span>
          {conversations.length > 0 && <span className="view-head-count">{conversations.length}</span>}
        </div>
        {conversations.length === 0 ? (
          <div className="view-empty">{t('history.empty')}</div>
        ) : (
          <div className="convs-list">
            {conversations.map((c) => (
              <div key={c.id} className={`conv ${c.id === conversationId ? 'on' : ''}`}>
                <button type="button" className="conv-main" onClick={() => onOpen(c.id)} disabled={busy}>
                  <span className="conv-t">{c.title || c.lastUserText || t('history.untitled')}</span>
                  <span className="conv-m">
                    <span>{fmtTime(c.lastMessageAt ?? c.updatedAt)}</span>
                    <span>{t('history.count', { count: c.messageCount ?? 0 })}</span>
                  </span>
                </button>
                <button
                  type="button"
                  className="conv-del"
                  title={t('history.delete')}
                  aria-label={t('history.delete')}
                  onClick={() => setPendingDelete(c.id)}
                  disabled={busy}
                >
                  <IconDelete />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>
      {pendingDelete !== null && (
        <ConfirmDialog
          title={t('history.delete')}
          description={t('history.deleteConfirm')}
          cancelLabel={t('history.deleteCancel')}
          confirmLabel={t('history.deleteAction')}
          busy={busy}
          onCancel={closeDelete}
          onConfirm={confirmDelete}
        />
      )}
    </>
  );
}
