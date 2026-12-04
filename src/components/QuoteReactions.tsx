import { useEffect, useRef, useState } from 'react';
import { AtSign, Check, Flame, HeartHandshake, Lightbulb, Loader2, MessageCircle, Pencil, Reply, Send } from 'lucide-react';
import { cn } from '../lib/utils';
import type { DailyQuoteComment } from '../lib/types';
import { MessageAvatar } from './TentMessenger';
import { RelativeTime } from './RelativeTime';
import { announceNewcomerGuidanceAction } from '../lib/newcomerGuidance';

export type ReactionActor = {
  user_id: string;
  display_name: string;
  avatar_url: string | null;
};

export type QuoteReactionState = Record<string, { count: number; reacted: boolean; actors?: ReactionActor[] }>;
export type QuoteReactionGuideScope = 'welcome-daily-verse' | 'welcome-other-quote';

const REACTIONS = [
  { type: 'amen', label: 'Amen', icon: HeartHandshake },
  { type: 'spark', label: 'Fire', icon: Flame },
  { type: 'thoughtful', label: 'Think', icon: Lightbulb },
];

const reactionButtonClass = 'inline-flex h-7 min-w-7 items-center justify-center gap-1.5 rounded-full border px-1.5 text-[11px] font-bold transition-colors';

export function QuoteReactions({
  state,
  disabled,
  onReact,
  quoteUserId,
  quoteRecordDate,
  currentUserId,
  fetchComments,
  onComment,
  onReply,
  onEditComment,
  onCommentOpenChange,
  onMessageOpenChange,
  guideScope,
  loadCommentPreview = true,
  previewLimit = 2,
  scrollableCommentPreview = false,
  commentsTitle = 'Quote Comments',
  commentPlaceholder = 'Comment on this quote...',
  commentButtonLabel = 'Comments',
  emptyCommentsText = 'No comments yet.',
}: {
  state?: QuoteReactionState;
  disabled?: boolean;
  onReact: (reactionType: string) => void | Promise<void>;
  quoteUserId?: string;
  quoteRecordDate?: string;
  currentUserId?: string;
  fetchComments?: (quoteUserId: string, quoteRecordDate: string) => Promise<DailyQuoteComment[]>;
  onComment?: (body: string) => Promise<void>;
  onReply?: (body: string, parentCommentId: string, mentionedUserIds: string[]) => Promise<void>;
  onEditComment?: (commentId: string, body: string) => Promise<void>;
  onCommentOpenChange?: (open: boolean) => void;
  onMessageOpenChange?: (open: boolean) => void;
  guideScope?: QuoteReactionGuideScope;
  loadCommentPreview?: boolean;
  previewLimit?: number;
  scrollableCommentPreview?: boolean;
  commentsTitle?: string;
  commentPlaceholder?: string;
  commentButtonLabel?: string;
  emptyCommentsText?: string;
}) {
  const [comments, setComments] = useState<DailyQuoteComment[]>([]);
  const [body, setBody] = useState('');
  const [loadingComments, setLoadingComments] = useState(false);
  const [commenting, setCommenting] = useState(false);
  const [commentError, setCommentError] = useState<string | null>(null);
  const [showComments, setShowComments] = useState(false);
  const [replyTarget, setReplyTarget] = useState<DailyQuoteComment | null>(null);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editingBody, setEditingBody] = useState('');
  const fetchCommentsRef = useRef(fetchComments);
  const loadedCommentsKeyRef = useRef<string | null>(null);
  const commentsPanelRef = useRef<HTMLDivElement | null>(null);
  const commentInputRef = useRef<HTMLTextAreaElement | null>(null);
  const commentsEnabled = Boolean(quoteUserId && quoteRecordDate && fetchComments && onComment && currentUserId);
  const commentsPanelOpen = commentsEnabled && (showComments || Boolean(replyTarget));
  const commentsKey = quoteUserId && quoteRecordDate ? `${quoteUserId}:${quoteRecordDate}` : null;
  const guideReactionAction = guideScope === 'welcome-daily-verse' ? 'welcome_verse_reacted' : 'welcome_quote_reacted';
  const guideCommentAction = guideScope === 'welcome-daily-verse' ? 'welcome_verse_commented' : 'welcome_quote_commented';

  useEffect(() => {
    /* Do not emit a false value on mount or unmount. The same pause callback
       can also be owned by a profile messenger, and an unrelated comment
       component must not close or unpause that messenger. */
    if (commentsPanelOpen) onCommentOpenChange?.(true);
  }, [commentsPanelOpen, onCommentOpenChange]);

  useEffect(() => {
    if (!showComments) return;
    const reveal = () => commentsPanelRef.current?.scrollIntoView({ block: 'start', inline: 'nearest' });
    const frame = window.requestAnimationFrame(reveal);
    const afterResize = window.setTimeout(reveal, 320);
    return () => {
      window.cancelAnimationFrame(frame);
      window.clearTimeout(afterResize);
    };
  }, [showComments]);

  useEffect(() => {
    if (!showComments || !replyTarget) return;
    const frame = window.requestAnimationFrame(() => commentInputRef.current?.focus());
    return () => window.cancelAnimationFrame(frame);
  }, [replyTarget, showComments]);

  useEffect(() => {
    fetchCommentsRef.current = fetchComments;
  }, [fetchComments]);

  useEffect(() => {
    loadedCommentsKeyRef.current = null;
    setComments([]);
    setCommentError(null);
  }, [commentsKey]);

  useEffect(() => {
    const loadComments = fetchCommentsRef.current;
    if (!commentsEnabled || !quoteUserId || !quoteRecordDate || !loadComments) {
      setComments([]);
      return;
    }
    if (!loadCommentPreview && !commentsPanelOpen) return;
    // An authoritative zero count is enough for a closed preview. Opening it still loads comments.
    if (!commentsPanelOpen && state?.comments?.count === 0) return;
    if (!commentsPanelOpen && (document.visibilityState !== 'visible' || document.body.dataset.fullCircleArenaLive === 'true')) return;
    if (!commentsKey || loadedCommentsKeyRef.current === commentsKey) return;

    let cancelled = false;
    let settled = false;
    loadedCommentsKeyRef.current = commentsKey;
    setLoadingComments(true);
    loadComments(quoteUserId, quoteRecordDate)
      .then((items) => { if (!cancelled) setComments(items); })
      .catch(() => {
        if (loadedCommentsKeyRef.current === commentsKey) loadedCommentsKeyRef.current = null;
        if (!cancelled) setCommentError('Comments need setup before they can load.');
      })
      .finally(() => {
        settled = true;
        if (!cancelled) setLoadingComments(false);
      });
    return () => {
      cancelled = true;
      if (!settled && loadedCommentsKeyRef.current === commentsKey) loadedCommentsKeyRef.current = null;
    };
  }, [commentsEnabled, commentsKey, commentsPanelOpen, loadCommentPreview, quoteRecordDate, quoteUserId, state?.comments?.count]);

  const submitComment = async () => {
    if (!onComment || !body.trim()) return;
    setCommentError(null);
    setCommenting(true);
    try {
      if (replyTarget && onReply) {
        await onReply(body.trim(), replyTarget.id, [replyTarget.commenter_user_id]);
      } else {
        await onComment(body.trim());
        if (guideScope) announceNewcomerGuidanceAction(guideCommentAction);
      }
      setBody('');
      setReplyTarget(null);
      if (quoteUserId && quoteRecordDate && fetchComments) {
        setComments(await fetchComments(quoteUserId, quoteRecordDate));
      }
    } catch (err: any) {
      setCommentError(err?.message || 'Could not post comment.');
    }
    setCommenting(false);
  };

  const submitEdit = async () => {
    if (!onEditComment || !editingCommentId || !editingBody.trim()) return;
    setCommenting(true);
    try {
      await onEditComment(editingCommentId, editingBody.trim());
      setEditingCommentId(null);
      setEditingBody('');
      if (quoteUserId && quoteRecordDate && fetchComments) setComments(await fetchComments(quoteUserId, quoteRecordDate));
    } catch (err: any) {
      setCommentError(err?.message || 'Could not edit comment.');
    }
    setCommenting(false);
  };

  const commentTotal = Math.max(Number(state?.comments?.count || 0), comments.length);
  const previewComments = scrollableCommentPreview ? comments : comments.slice(0, Math.max(0, previewLimit));
  const topLevelComments = comments.filter((comment) => !comment.parent_comment_id);
  const repliesByParent = comments.reduce<Record<string, DailyQuoteComment[]>>((map, comment) => {
    if (comment.parent_comment_id) {
      if (!map[comment.parent_comment_id]) map[comment.parent_comment_id] = [];
      map[comment.parent_comment_id].push(comment);
    }
    return map;
  }, {});
  const reactionActors = Array.from(new Map(
    REACTIONS.flatMap((reaction) => state?.[reaction.type]?.actors || [])
      .map((actor) => [actor.user_id, actor]),
  ).values()).slice(0, 5);

  const submitReaction = async (reactionType: string, alreadyReacted: boolean) => {
    try {
      await onReact(reactionType);
      if (guideScope && !alreadyReacted) announceNewcomerGuidanceAction(guideReactionAction);
    } catch {
      // The owning screen restores its optimistic state and reports the error.
    }
  };

  return (
    <div className="mt-6 space-y-3 pt-2">
      <div className="flex flex-wrap items-center gap-1.5">
        {REACTIONS.map((reaction) => {
          const Icon = reaction.icon;
          const data = state?.[reaction.type] || { count: 0, reacted: false };
          return (
            <button
              key={reaction.type}
              type="button"
              disabled={disabled}
              onClick={() => void submitReaction(reaction.type, data.reacted)}
              data-guide={guideScope ? `${guideScope}-reaction` : undefined}
              data-reaction-type={reaction.type}
              className={cn(
                reactionButtonClass,
                data.reacted
                  ? 'border-brass/50 bg-brass-soft text-brass'
                  : 'border-border bg-surface-2 text-stone hover:border-brass/40 hover:text-brass',
              )}
              title={reaction.label}
              aria-pressed={data.reacted}
              aria-label={`${reaction.label}: ${data.count} reactions`}
            >
              <Icon size={12} fill={data.reacted ? 'currentColor' : 'none'} />
              <span className="text-[10px] opacity-85">{data.count}</span>
            </button>
          );
        })}
        {commentsEnabled && (
          <button
            type="button"
            onClick={() => setShowComments(true)}
            data-guide={guideScope ? `${guideScope}-comment-open` : undefined}
            className={cn(reactionButtonClass, 'border-border bg-surface-2 text-stone hover:border-royal/40 hover:text-royal')}
            title={commentButtonLabel}
            aria-label={`${commentTotal} ${commentButtonLabel.toLowerCase()}`}
            aria-expanded={showComments}
          >
            <MessageCircle size={12} /> <span className="text-[10px] opacity-85">{commentTotal}</span>
          </button>
        )}
      </div>

      {reactionActors.length > 0 && (
        <div className="flex items-center -space-x-2" aria-label={`${reactionActors.length} camp members reacted`}>
          {reactionActors.map((actor) => (
            <MessageAvatar
              key={actor.user_id}
              profile={{
                id: actor.user_id,
                display_name: actor.display_name,
                email: null,
                avatar_url: actor.avatar_url,
                whatsapp_number: null,
                language_code: null,
                country_code: null,
                created_at: '',
              }}
              currentUserId={currentUserId}
              size="xs"
              onOpenChange={onMessageOpenChange || onCommentOpenChange}
            />
          ))}
        </div>
      )}

      {commentsEnabled && !showComments && previewComments.length > 0 && (
        <div
          className={cn('space-y-1.5', scrollableCommentPreview && 'max-h-24 overflow-y-auto overscroll-contain pr-1')}
          style={scrollableCommentPreview ? { WebkitOverflowScrolling: 'touch', touchAction: 'pan-y' } : undefined}
          role={scrollableCommentPreview ? 'region' : undefined}
          aria-label={scrollableCommentPreview ? commentsTitle : undefined}
          data-no-scroll-fade
        >
          {previewComments.map((comment) => (
            <div key={comment.id} className="flex items-start gap-2 rounded-xl border border-border bg-surface-2/90 px-2.5 py-2">
              <MessageAvatar
                profile={{
                  id: comment.commenter_user_id,
                  display_name: comment.display_name || 'User',
                  email: null,
                  avatar_url: comment.avatar_url,
                  whatsapp_number: null,
                  language_code: null,
                  country_code: null,
                  created_at: comment.created_at,
                }}
                currentUserId={currentUserId}
                size="sm"
                onOpenChange={onMessageOpenChange || onCommentOpenChange}
              />
              <div className="min-w-0 flex-1">
                <p className="text-[11px] font-extrabold text-ink">{comment.display_name || 'User'} <RelativeTime value={comment.created_at} className="font-medium text-stone-dim" /></p>
                <p className="line-clamp-2 text-xs leading-snug text-stone">{comment.body}</p>
              </div>
              {scrollableCommentPreview && !comment.parent_comment_id && <button
                type="button"
                className="icon-btn h-7 w-7 shrink-0 p-0"
                title={`Reply to ${comment.display_name || 'User'}`}
                aria-label={`Reply to ${comment.display_name || 'User'}`}
                onClick={() => {
                  setReplyTarget(comment);
                  setBody(`@${comment.display_name || 'User'} `);
                  setShowComments(true);
                }}
              ><Reply size={13} /></button>}
            </div>
          ))}
        </div>
      )}

      {commentsEnabled && showComments && (
        <div
          ref={commentsPanelRef}
          className="mt-3 rounded-2xl border border-royal/25 bg-surface/95 p-4 shadow-sm animate-slide-up"
          onTouchStart={(event) => event.stopPropagation()}
          onTouchEnd={(event) => event.stopPropagation()}
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <h3 className="font-display text-base font-semibold text-ink">{commentsTitle}</h3>
              <p className="text-xs text-stone">Visible to cadets, sentries, and instructors.</p>
            </div>
            <button
              type="button"
              onClick={() => {
                setReplyTarget(null);
                setBody('');
                setShowComments(false);
                onCommentOpenChange?.(false);
              }}
              className="btn-ghost text-xs px-2 py-1"
            >
              Hide
            </button>
          </div>
          {replyTarget && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-md border border-peri/25 bg-peri-soft px-3 py-2">
              <p className="min-w-0 truncate text-[11px] font-semibold text-peri">Replying to @{replyTarget.display_name || 'User'}</p>
              <button type="button" className="text-[10px] font-bold text-stone hover:text-ink" onClick={() => { setReplyTarget(null); setBody(''); }}>
                Cancel
              </button>
            </div>
          )}
          <div className="mb-3 flex min-w-0 items-end gap-2">
            <button
              type="button"
              onClick={() => setBody((current) => /(^|\s)@all(?:\s|$)/i.test(current) ? current : `${current}${current && !/\s$/.test(current) ? ' ' : ''}@all `)}
              className="icon-btn mb-1 h-9 w-9 flex-shrink-0 p-0"
              aria-label="Mention everyone in Full Circle"
              title="Mention everyone in Full Circle"
            >
              <AtSign size={15} />
            </button>
            <textarea
              ref={commentInputRef}
              rows={2}
              className="input-field max-h-28 min-h-16 min-w-0 flex-1 resize-y overflow-y-auto py-2 text-base sm:text-sm"
              maxLength={500}
              placeholder={replyTarget ? `Reply to ${replyTarget.display_name || 'this comment'}...` : commentPlaceholder}
              value={body}
              onChange={(event) => setBody(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void submitComment(); } }}
              data-guide={guideScope ? `${guideScope}-comment-input` : undefined}
            />
            <button type="button" onClick={submitComment} disabled={!body.trim() || commenting} className="btn-primary h-10 min-w-10 flex-shrink-0 px-2" aria-label={replyTarget ? 'Send reply' : 'Post comment'} data-guide={guideScope ? `${guideScope}-comment-submit` : undefined}>
              {commenting ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
            </button>
          </div>
          {commentError && <p className="mb-2 text-xs text-coral">{commentError}</p>}
          <div className="max-h-[min(42svh,22rem)] space-y-2 overflow-y-auto overscroll-contain pr-1" style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-y' }} data-no-scroll-fade>
            {loadingComments && <p className="text-xs text-stone flex items-center gap-1"><Loader2 size={12} className="animate-spin" /> Loading comments...</p>}
            {!loadingComments && comments.length === 0 && <p className="text-xs text-stone">{emptyCommentsText}</p>}
            {topLevelComments.map((comment) => (
              <div key={comment.id} className="space-y-2">
                <div className="flex items-start gap-2 rounded-lg border border-border bg-surface-2 p-2">
                  <MessageAvatar
                    profile={{
                      id: comment.commenter_user_id,
                      display_name: comment.display_name || 'User',
                      email: null,
                      avatar_url: comment.avatar_url,
                      whatsapp_number: null,
                      language_code: null,
                      country_code: null,
                      created_at: comment.created_at,
                    }}
                    currentUserId={currentUserId}
                    size="sm"
                    onOpenChange={onMessageOpenChange || onCommentOpenChange}
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-bold text-ink">
                      {comment.display_name} <span className="font-medium text-brass">({comment.rank_label})</span> <RelativeTime value={comment.created_at} className="font-medium text-stone-dim" />
                    </p>
                    {editingCommentId === comment.id ? (
                      <div className="mt-1 flex items-end gap-2">
                        <textarea value={editingBody} onChange={(event) => setEditingBody(event.target.value)} className="input-field min-h-14 flex-1 text-xs" autoFocus />
                        <button type="button" onClick={() => void submitEdit()} disabled={!editingBody.trim() || commenting} className="icon-btn" aria-label="Save comment"><Check size={13} /></button>
                      </div>
                    ) : <p className="text-sm text-stone leading-snug">{comment.body}</p>}
                    {onEditComment && comment.commenter_user_id === currentUserId && editingCommentId !== comment.id && <button type="button" className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-peri" onClick={() => { setEditingCommentId(comment.id); setEditingBody(comment.body); }}><Pencil size={10} /> Edit</button>}
                    <button
                      type="button"
                      className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-peri"
                      onClick={() => {
                        setReplyTarget(comment);
                        setBody(`@${comment.display_name || 'User'} `);
                      }}
                    >
                      <Reply size={11} /> Reply
                    </button>
                  </div>
                </div>
                {(repliesByParent[comment.id] || []).map((reply) => (
                  <div key={reply.id} className="ml-8 flex items-start gap-2 rounded-lg border border-border bg-surface/75 p-2">
                    <MessageAvatar
                      profile={{
                        id: reply.commenter_user_id,
                        display_name: reply.display_name || 'User',
                        email: null,
                        avatar_url: reply.avatar_url,
                        whatsapp_number: null,
                        language_code: null,
                        country_code: null,
                        created_at: reply.created_at,
                      }}
                      currentUserId={currentUserId}
                      size="sm"
                      onOpenChange={onMessageOpenChange || onCommentOpenChange}
                    />
                    <div className="min-w-0 flex-1">
                      <p className="text-[11px] font-bold text-ink">{reply.display_name || 'User'} <RelativeTime value={reply.created_at} className="font-medium text-stone-dim" /></p>
                      {editingCommentId === reply.id ? (
                        <div className="mt-1 flex items-end gap-2">
                          <textarea value={editingBody} onChange={(event) => setEditingBody(event.target.value)} className="input-field min-h-14 flex-1 text-xs" autoFocus />
                          <button type="button" onClick={() => void submitEdit()} disabled={!editingBody.trim() || commenting} className="icon-btn" aria-label="Save reply"><Check size={13} /></button>
                        </div>
                      ) : <p className="text-xs leading-snug text-stone">{reply.body}</p>}
                      {onEditComment && reply.commenter_user_id === currentUserId && editingCommentId !== reply.id && <button type="button" className="mt-1 inline-flex items-center gap-1 text-[10px] font-semibold text-peri" onClick={() => { setEditingCommentId(reply.id); setEditingBody(reply.body); }}><Pencil size={10} /> Edit</button>}
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
