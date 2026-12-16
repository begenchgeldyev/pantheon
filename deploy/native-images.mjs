import { isAbsolute } from 'node:path';
import { s as buildInterSessionPromptContext } from './input-provenance-D1LHo5Qj.mjs';

export const telegramPhotoInput = Symbol('pantheon.telegramPhotoInput');
export const unavailablePhotoNotice = 'The current Telegram photos are unavailable or incomplete. Do not act on the caption alone; ask the user to resend the photos.';
export const photoTargetAgent = (key) => {
  if (key === 'agent:main:main') return 'main';
  if (key === 'agent:seneca:main') return 'seneca';
};

export const photoCaptionStart = '[Telegram photo caption]';
const captionEnd = '[/Telegram photo caption]';
const captionBlocks = (captions) => captions.map((caption) => `${photoCaptionStart}\n${caption}\n${captionEnd}`).join('\n');

export function collectTelegramPhotos({ message, album, buffered, media }) {
  const messages = album ?? (buffered.length ? buffered : [message]);
  const photos = messages.filter((item) => item.photo?.length > 0);
  if (!photos.length) return;
  const captions = photos.map((photo) => photo.caption ?? '');
  const messageIds = photos.map((photo) => String(photo.message_id));
  const indexFor = (messageId) => {
    const matches = media.flatMap((fact, index) => fact.messageId === messageId ? [index] : []);
    return matches.length === 1 ? matches[0] : -1;
  };
  const factIndexes = messageIds.map(indexFor);
  const sameSender = photos.every((photo) => photo.from?.id === message.from?.id && photo.chat?.id === message.chat?.id);
  const complete = sameSender && !photos.some((photo) => photo.forward_origin || photo.sender_chat) && factIndexes.every((index) => media[index]?.kind === 'image' && media[index]?.path);
  return { captions, messageIds, factIndexes: complete ? factIndexes : [] };
}

export function bindTelegramPhotoTurn(input, { media, currentTurnImages, recorder, sourceMessageId, messageId, isOwnerCurrent }) {
  const indexes = new Set(input.factIndexes);
  const valid = recorder && sourceMessageId === messageId && input.factIndexes.every((index, pos) => media[index]?.messageId === input.messageIds[pos] && media[index]?.kind === 'image' && media[index]?.path && !media[index]?.hydrationSuppressed) && (currentTurnImages.imageSourceIndexes ?? []).every((index) => index !== undefined);
  const nonImagePaths = media.slice(0, input.mediaCount ?? media.length).flatMap((fact, index) => !indexes.has(index) && ['audio', 'video', 'document'].includes(fact.kind) && !fact.transcribed && fact.path ? [fact.path] : []);
  return { ...input, factIndexes: valid ? input.factIndexes : [], nonImagePaths, recorder, isOwnerCurrent };
}

function nativeImageAttachment(image) {
  const { type, mimeType, data } = image ?? {};
  if (type !== 'image' || !/^image\/[a-z0-9][a-z0-9.+-]*$/u.test(mimeType ?? '') || mimeType === 'image/svg+xml' || typeof data !== 'string' || !data || Buffer.from(data, 'base64').toString('base64') !== data) return;
  return Object.freeze({ type, mimeType, content: data });
}

export function createNativePhotoHandoff(input, signal) {
  let attachments;
  let active = true;
  const invalidate = () => {
    active = false;
    attachments = undefined;
  };
  const assertCurrent = () => {
    if (!active || signal?.aborted || !attachments || input.isOwnerCurrent?.() !== true) throw new Error(unavailablePhotoNotice);
  };
  const captions = [...input?.captions ?? []];
  const indexes = [...input?.factIndexes ?? []];
  const nonImagePaths = [...input?.nonImagePaths ?? []];
  const invalid = !captions.length || !indexes.length || captions.some((caption) => typeof caption !== 'string') || indexes.some((index) => !Number.isSafeInteger(index) || index < 0) || new Set(indexes).size !== indexes.length || nonImagePaths.some((path) => typeof path !== 'string' || !isAbsolute(path) || /[\r\n\0]/u.test(path));
  const rawCaptionBlocks = captionBlocks(captions);
  const isPhotoUnavailable = () => Boolean(input && !attachments);
  return {
    capture(result, recorder) {
      if (!input || !active) return;
      attachments = undefined;
      if (invalid || (input.recorder !== undefined && recorder !== input.recorder) || result.failedMediaCount !== 0 || result.images.length !== indexes.length || result.imageFactIndexes.length !== indexes.length) return;
      const byIndex = new Map(result.imageFactIndexes.map((index, pos) => [index, result.images[pos]]));
      const captured = indexes.map((index) => nativeImageAttachment(byIndex.get(index)));
      if (captured.every(Boolean)) attachments = Object.freeze(captured);
    },
    read() {
      if (!input) return;
      assertCurrent();
      return {
        attachments,
        message: [rawCaptionBlocks, ...nonImagePaths.map((path) => `File: ${path}`)].join('\n'),
        assertCurrent,
      };
    },
    get photoUnavailable() {
      return isPhotoUnavailable();
    },
    projectPrompt(prompt) {
      if (!input) return prompt;
      const notice = isPhotoUnavailable() ? `${unavailablePhotoNotice}\n` : '';
      return `${notice}${rawCaptionBlocks}\n\n${prompt}`;
    },
    invalidate,
  };
}

export function photoDispatchMessage(handoff, provenance) {
  return `${buildInterSessionPromptContext(provenance).text}\n${handoff.message}`;
}

export function telegramPhotoTranscriptProvenance(provenance) {
  return { ...provenance, kind: 'external_user', sourceChannel: 'telegram', sourcePromptPrefix: photoCaptionStart };
}

export function isNativePhotoProvenance(provenance) {
  return provenance?.kind === 'inter_session' && provenance.sourceSessionKey === 'agent:zeus:main' && provenance.sourceChannel === 'telegram' && provenance.sourceTool === 'sessions_send' && provenance.sourcePromptPrefix === photoCaptionStart;
}

export function isPhotoRequiredProvenance(provenance) {
  return isNativePhotoProvenance(provenance) || (provenance?.kind === 'external_user' && provenance.sourceChannel === 'telegram' && provenance.sourcePromptPrefix === photoCaptionStart);
}

export function isNativePhotoDispatch(message, provenance) {
  return isNativePhotoProvenance(provenance) && message?.startsWith(`${buildInterSessionPromptContext(provenance).text}\n${photoCaptionStart}\n`);
}

export function hasCompletePhotoPersistence(persistedMedia, expectedCount) {
  return expectedCount > 0 && persistedMedia.omission === 'none' &&
    persistedMedia.entries.filter(({ imageKind }) => imageKind === 'inline' || imageKind === 'offloaded').length === expectedCount;
}
