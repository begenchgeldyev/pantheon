from hashlib import sha256
import json
from pathlib import Path
from stat import S_ISDIR, S_ISREG


VERSION = "2026.10.10"
HELPER = "pantheon-native-images.mjs"
HELPERS = {HELPER: 'native-images.mjs', 'pantheon-agent-profiles.mjs': 'agent-profiles.mjs',
           'pantheon-photo-context.mjs': 'photo-context.mjs'}


def _import(names: str) -> tuple[str, str]:
    return "import ", f'import {{ {names} }} from "./{HELPER}";\nimport '


PATCHES = {
    'agent-command-BxfPyneb.mjs': (
        '02ffe6b13dc426099956d5f643ccf57dab232feac549ed16b4ce379fb372278c',
        ('import ', 'import { m as withoutGatewayToolCallerIdentity, o as getGatewayToolCallerIdentity } from "./gateway-caller-context-4PMKhr4G.mjs";\nimport '),
        (
            'async function runCommandPreflightMaintenance(params) {',
            '''function isZeusTelegramRecipientPreflight({ prepared, opts }) {
	const caller = getGatewayToolCallerIdentity();
	const provenance = opts.inputProvenance;
	const recipient = prepared.sessionAgentId;
	return Boolean(opts.operationalRunInstance && caller?.operationalRunInstance && opts.operationalRunInstance !== caller.operationalRunInstance &&
		caller.agentId === "zeus" && caller.sessionKey === "agent:zeus:main" && caller.turnSourceChannel === "telegram" &&
		provenance?.kind === "inter_session" && provenance.sourceTool === "sessions_send" && provenance.sourceChannel === caller.turnSourceChannel &&
		provenance.sourceSessionKey === caller.sessionKey && provenance.sourceRole !== "subagent" &&
		(recipient === "main" || recipient === "seneca") && prepared.sessionKey === `agent:${recipient}:main`);
}
async function runCommandPreflightMaintenance(params) {''',
        ),
        (
            '\t\tpendingUserEntryId: preflightAdmission?.entryId,\n\t\tsessionEntry,',
            '\t\tpendingUserEntryId: preflightAdmission?.entryId,\n'
            '\t\trunCompactionInScope: isZeusTelegramRecipientPreflight(params) ? withoutGatewayToolCallerIdentity : void 0,\n'
            '\t\tsessionEntry,',
        ),
    ),
    'agent-runner-memory-DmqaArN3.mjs': (
        '4ea92ca72dffc15c45c81ead444cb585c936e501216dd267a32f9cbae66dedc1',
        (
            '\t\tconst result = await (await embeddedAgentRuntimeLoader.load()).compactEmbeddedAgentSession({',
            '\t\tconst { compactEmbeddedAgentSession } = await embeddedAgentRuntimeLoader.load();\n'
            '\t\tconst compact = () => compactEmbeddedAgentSession({',
        ),
        (
            '\t\t});\n\t\tif (!result?.ok || !result.compacted) {',
            '\t\t});\n'
            '\t\tconst result = await (params.runCompactionInScope ? params.runCompactionInScope(compact) : compact());\n'
            '\t\tif (!result?.ok || !result.compacted) {',
        ),
    ),
    'primitives-Ped9kAI8.mjs': (
        '868d0db9fa3fbebfeabc319d644043bee7170148c0b684bf59a710417da8674a',
        ('\tsourcePromptPrefix: Type.Optional(Type.String()),',
         '\tsourcePromptPrefix: Type.Optional(Type.String()),\n'
         '\ttelegramInstructionId: Type.Optional(Type.String({ pattern: "^[1-9][0-9]{0,18}$" })),'),
    ),
    'input-provenance-D1LHo5Qj.mjs': (
        '0a6b18ed0e20d493ee954fd2923efe728838481797a1d98021a8870447d2cf77',
        ('\t\t"sourcePromptPrefix",', '\t\t"sourcePromptPrefix",\n\t\t"telegramInstructionId",'),
    ),
    "agent-scope-config-fjA2T9Gz.mjs": (
        "c812cfc73f703de6f904a6de06216cbd5cca8c4596b69b002ff2ce37054d0e64",
        ('import ', 'import { admissionProfile } from "./pantheon-agent-profiles.mjs";\nimport '),
        ('\tconst entry = resolveAgentEntry(cfg, id) ?? (!hasAgentRosterProperty(cfg)',
         '\tlet entry = resolveAgentEntry(cfg, id) ?? (!hasAgentRosterProperty(cfg)'),
        ('\tif (!entry) return;\n\tconst agentDefaults = cfg.agents?.defaults;',
         '\tif (!entry) return;\n\tconst profile = admissionProfile(id, cfg);\n'
         '\tif (profile) entry = { ...entry, model: { primary: `${profile.provider}/${profile.route}`, fallbacks: [] }, thinkingDefault: profile.effort };\n'
         '\tconst agentDefaults = cfg.agents?.defaults;'),
    ),
    "model-fallback-runner-XMcrtYQK.mjs": (
        "8db474eb0837bd42d11060b54974c68936486af228000692e50a0f602e7cd047",
        ('import ', 'import { pinRun } from "./pantheon-agent-profiles.mjs";\nimport '),
        ('\tconst plannedCandidates = resolveModelCandidateChain({',
         '\tparams = pinRun(params, params.cfg);\n\tconst plannedCandidates = resolveModelCandidateChain({'),
        ('\tconst operatorModelPolicy = operatorAuthority?.modelPolicy;',
         '\tif (params.pantheonProfile && (plannedCandidates.length !== 1 || plannedCandidates[0].provider !== params.provider || plannedCandidates[0].model !== params.model)) throw new Error("Unavailable household route");\n'
         '\tconst operatorModelPolicy = operatorAuthority?.modelPolicy;'),
    ),
    "sdk-B0aTjN8h.mjs": (
        "3b066c6319ff2113985e13836b99e26f1f8efe5f3972ba9b44338f7b730ca125",
        _import("intentionalSilence"),
        (
            '\treturn completion.outcome === "silent" && !shouldSkipNonVisibleTurnRetry({',
            '\treturn (completion.outcome === "silent" || params.payloadCount === 0 && assistant.silent && intentionalSilence(params.attempt)) && !shouldSkipNonVisibleTurnRetry({',
        ),
        (
            '\treturn allToolsProvenSettled && failedToolNames.size > 0 ?',
            '\tif (assistantState.silent && assistantState.nonVisibleEligibleForSilentReply && intentionalSilence(attempt)) return null;\n'
            '\treturn allToolsProvenSettled && failedToolNames.size > 0 ?',
        ),
    ),
    "images-BCeXIEbB.mjs": (
        "a11ded4f540bacbc2dcbbffc553aa8e7c84558e150c914512477193253ef3eed",
        (
            "\tconst attachmentRefs = slots.flatMap((slot) => slot.kind === \"offloaded\" && slot.factIndex !== void 0 ? refsByFact.get(slot.factIndex) ?? [] : []);\n"
            "\tconst attachmentKeys = new Set(attachmentRefs.map((ref) => refDedupeKey(ref, ref.workspaceDir ?? params.workspaceDir)));\n"
            "\tconst attachmentRawKeys = new Set(attachmentRefs.flatMap((ref) => ref.aliases.flatMap((alias) => rawAliasDedupeKey(alias) ?? [])));\n"
            "\tconst promptRefs = detectImageReferences(params.prompt).filter((ref) => !attachmentRawKeys.has(rawAliasDedupeKey(ref.raw) ?? \"\") && !attachmentKeys.has(refDedupeKey(ref, params.workspaceDir)));\n",
            "",
        ),
        (
            "\t}] : []), ...promptRefs];",
            "\t}] : [])];",
        ),
        (
            "\tfor (const ref of promptRefs) {\n"
            "\t\tconst image = await loadRef(ref);\n"
            "\t\tif (image) promptImages.push({\n"
            "\t\t\timage,\n"
            "\t\t\tfactIndex: null\n"
            "\t\t});\n"
            "\t}\n",
            "",
        ),
    ),
    "transport-status-DiKPKDxR.mjs": (
        "faa78657b1e89faac919c08562675c096f0f76e2a838402a43200dbce506d79a",
        ('\t\t\tconst callbackConversationId = buildTelegramConversationId({',
         '''\t\t\tif (data.startsWith("ph:")) {
                const click = globalThis[Symbol.for("pantheon.telegram.callback")];
                if (!click || callbackMessage.chat.type !== "private" || callbackMessage.forward_origin || callbackMessage.message_thread_id ||
                    callbackMessage.from?.id !== ctx.me.id || callback.from.is_bot || String(chatId) !== String(callback.from.id) ||
                    !authorizationCfg.commands?.ownerAllowFrom?.includes(`telegram:${callback.from.id}`)) return;
                const {route} = await resolveTelegramConversationRoute({cfg: authorizationCfg, accountId, chatId, isGroup, threadSpec});
                if (route.agentId !== "zeus" || route.accountId !== accountId) return;
                const text = await click(accountId, route.sessionKey, String(callback.from.id), String(chatId), data, String(callbackMessage.message_id));
                if (text) {
                    await clearRoutedCallbackButtons();
                    await actions.replyToCallbackChat(text);
                }
                return;
            }
\t\t\tconst callbackConversationId = buildTelegramConversationId({'''),
        (
            "\t\t\t\tallMedia: nativeMedia ? [media ? {\n",
            "\t\t\t\tallMedia: nativeMedia ? [media ? {\n"
            "\t\t\t\t\tsourceMessageId: String(msg.message_id),\n",
        ),
        (
            "\t\t\t\t\tkind: nativeMedia.kind,\n\t\t\t\t\tunavailable\n",
            "\t\t\t\t\tsourceMessageId: String(msg.message_id),\n"
            "\t\t\t\t\tkind: nativeMedia.kind,\n\t\t\t\t\tunavailable\n",
        ),
        (
            "\t\t\t\t\t...finalIngressMessageId != null ? { messageIdOverride: String(finalIngressMessageId) } : {},",
            "\t\t\t\t\tpantheonAlbumMessages: entry.messages.map(({ msg }) => msg),\n"
            "\t\t\t\t\t...finalIngressMessageId != null ? { messageIdOverride: String(finalIngressMessageId) } : {},",
        ),
    ),
    "bot-message-B569oFnK.mjs": (
        "6ee0f386b91d8845f95e10416fc94b4255441a25f5c9208154e6fca8166c1e7e",
        ('import ', 'import { acceptsProfiles } from "./pantheon-agent-profiles.mjs";\n'
         'import { telegramImages, telegramPhotoInput, originalTelegramMessage } from "./pantheon-native-images.mjs";\nimport '),
        ('\t\t...audioTranscribedMediaIndex !== void 0 ? { audioTranscribedMediaIndex } : {},',
         '\t\t...audioTranscribedMediaIndex !== void 0 ? { audioTranscribedMediaIndex, preflightTranscript } : {},'),
        ('\tconst ackReaction = resolveAckReaction(cfg, route.agentId, {',
         '''\tconst original = primaryCtx.update?.message;
    if (process.env.PANTHEON_PROFILE_FILE && original && route.agentId === "zeus" && !isGroup &&
        !options?.bufferedMessages?.length && !options?.pantheonAlbumMessages && originalTelegramMessage(original, msg) &&
        original.message_id === msg.message_id && cfg.commands?.ownerAllowFrom?.includes(`telegram:${original.from?.id}`)) {
        ctxPayload[Symbol.for("pantheon.telegram.origin")] = {
            account:route.accountId, session:route.sessionKey, message:original, transcript:bodyResult.preflightTranscript,
            effective: state => acceptsProfiles(state, cfg),
            send: async (text, buttons) => String((await bot.api.sendMessage(original.chat.id, text, {
                reply_markup:{inline_keyboard:buttons.map(button=>[button])}
            })).message_id)
        };
    }
\tconst ackReaction = resolveAckReaction(cfg, route.agentId, {'''),
        ('\tconst ctxPayload = await sessionRuntime.buildChannelInboundEventContext({',
         '\tconst photos = route.agentId === "zeus" && telegramImages({ cfg, route, messageId, message: msg, album: options?.pantheonAlbumMessages, buffered: bufferedMessages, media: currentMediaFacts });\n'
         '\tconst ctxPayload = await sessionRuntime.buildChannelInboundEventContext({'),
        ('\t\t\t\tmedia: replyMediaFacts\n',
         '\t\t\t\tmedia: photos ? replyMediaFacts.filter(fact => fact.kind !== "image" && !fact.contentType?.startsWith("image/")) : replyMediaFacts\n'),
        (
            "\t\tkind: media.kind,\n\t\ttranscribed: index !== void 0",
            "\t\tkind: media.kind,\n"
            "\t\t...media.sourceMessageId ? { messageId: media.sourceMessageId } : {},\n"
            "\t\ttranscribed: index !== void 0",
        ),
        (
            "\tconst pinnedMainDmOwner = !isGroup ?",
            "\tif (photos) ctxPayload[telegramPhotoInput] = { ...photos, messageId, senderId, accountId: route.accountId, mediaCount: currentMediaFacts.length };\n"
            "\tconst pinnedMainDmOwner = !isGroup ?",
        ),
        ('\t\tturn.agentRunFailed = readAgentRunTerminalOutcome(turnResult.dispatchResult) === "failed";',
         '\t\tturn.agentRunFailed = readAgentRunTerminalOutcome(turnResult.dispatchResult) === "failed";\n'
         '\t\tturn.suppressTerminalFailureFallback = turnResult.dispatchResult.suppressTerminalFailureFallback === true;'),
        ('if (!isRoomEvent && !turn.previewLifecycle.finalSuppressed && !turn.sendPolicyDenied && !turn.finalDispatchClaimed && (!suppressFailureFallback || turn.agentRunFailed)',
         'if (!isRoomEvent && (!turn.suppressTerminalFailureFallback || turn.dispatchError) && !turn.previewLifecycle.finalSuppressed && !turn.sendPolicyDenied && !turn.finalDispatchClaimed && (!suppressFailureFallback || turn.agentRunFailed)'),
    ),
    "dispatch-from-config-iu2vUte6.mjs": (
        "ac547ef92f065fda4a99a09286e8b917261ec2d5674b2e5a2df17d851b9b77f0",
        ('\t\tfailDispatchReplyOperation(error, "failed");\n\t\tif (!didDeliverVisiblePartialReply)',
         '\t\tfailDispatchReplyOperation(error, "failed");\n'
         '\t\tif (state.replyOperationRunState.acceptedOwnerPrivateTelegramZeus) {\n'
         '\t\t\tstate.replyOperationRunState.suppressTerminalFailureFallback = true;\n'
         '\t\t\treturn;\n'
         '\t\t}\n\t\tif (!didDeliverVisiblePartialReply)'),
        ('\t\t\t\treturn hookRunner.runBeforeDispatch({',
         '\t\t\t\treturn hookRunner.runBeforeDispatch({\n'
         '\t\t\t\t\t[Symbol.for("pantheon.telegram.origin")]: ctx[Symbol.for("pantheon.telegram.origin")],'),
    ),
    "get-reply-C3txuFH6.mjs": (
        "930d293dd09d7d917599279ed21df7f491a1acc44559eb3f12fe7bde1a54de95",
        _import("bindTelegramPhotoTurn, telegramPhotoInput, telegramPhotoTranscriptProvenance"),
        (
            "\tconst userTurnInput = userTurnTranscriptText !== void 0 || userTurnMediaForPersistence.length > 0 ? {",
            "\tconst photoInput = agentId === \"zeus\" && !isHeartbeat && !isRoomEvent && messageProvider === \"telegram\" &&\n"
            "\t\t(!inputProvenance || inputProvenance.kind === \"external_user\") ? ctx[telegramPhotoInput] : void 0;\n"
            "\tconst userTurnInput = photoInput || userTurnTranscriptText !== void 0 || userTurnMediaForPersistence.length > 0 ? {",
        ),
        (
            "\t\t...inputProvenance && !isHeartbeat ? { provenance: inputProvenance } : {},",
            "\t\t...photoInput ? { provenance: telegramPhotoTranscriptProvenance(inputProvenance, photoInput.messageId) } : inputProvenance && !isHeartbeat ? { provenance: inputProvenance } : {},",
        ),
        (
            "\tconst followupRun = {\n\t\tprompt: queuedBody,",
            "\tconst liveOwner = getCommandOwnerAuthority(sessionCtx);\n"
            "\tconst pantheonPhotoTurn = photoInput ? bindTelegramPhotoTurn(photoInput, {\n"
            "\t\tmedia: userTurnMediaForPersistence.slice(0, ctxMediaForPersistence.length),\n"
            "\t\tcurrentTurnImages,\n"
            "\t\trecorder: opts?.userTurnTranscriptRecorder ? void 0 : userTurnTranscriptRecorder,\n"
            "\t\tsourceMessageId, messageId: photoInput.messageId,\n"
            "\t\tisOwnerCurrent: () => !isHeartbeat && !isRoomEvent && messageProvider === \"telegram\" && replyRoute.chatType === \"direct\" &&\n"
            "\t\t\t(!inputProvenance || inputProvenance.kind === \"external_user\") && command.senderIsOwner === true &&\n"
            "\t\t\tBoolean(photoInput.senderId) && ctx.SenderIsBot === false && photoInput.senderId === sessionCtx.SenderId && photoInput.accountId === replyRoute.accountId &&\n"
            "\t\t\t(liveOwner?.isCurrent() ?? isConfiguredCommandOwner(readRuntimeConfig(), { channel: \"telegram\", accountId: photoInput.accountId, senderId: photoInput.senderId }))\n"
            "\t}) : void 0;\n"
            "\tconst followupRun = {\n"
            "\t\t...pantheonPhotoTurn ? { pantheonPhotoTurn, disableCollectBatching: true } : {},\n"
            "\t\tprompt: queuedBody,",
        ),
    ),
    "dispatch-from-config.finalize-DA85V8MZ.mjs": (
        "c0fee2aa64231a3312ed2b14021f83ea222451f23209b6eb7c667bedd66e07e6",
        ('return resolveReplyCompletion(owned?.expectation ?? "required", beforeAgentRunBlocked',
         'const completion = resolveReplyCompletion(owned?.expectation ?? "required", beforeAgentRunBlocked'),
        (' : delivery === "missing" ? "empty" : delivery);',
         ' : delivery === "missing" ? "empty" : delivery);\n'
         '\t\treturn completion.outcome === "missing" && state.replyOperationRunState.suppressTerminalFailureFallback ? resolveReplyCompletion("optional", "empty") : completion;'),
        ('\t\t...getObservedReplyDelivery() ? { observedReplyDelivery: true } : {},',
         '\t\t...getObservedReplyDelivery() ? { observedReplyDelivery: true } : {},\n'
         '\t\t...state.replyOperationRunState.suppressTerminalFailureFallback ? { suppressTerminalFailureFallback: true } : {},'),
    ),
    "agent-runner-failure-reply-CxNfPykt.mjs": (
        "6110d25e5ca2de9872497fe11ff28f0f6e9bdf4dff1852eb7cc3865833394a99",
        _import("markSyntheticOwnerFailure"),
        ('\t\ttext: classifiedFailure,\n\t\tisGenericRunnerFailure: false',
         '\t\ttext: classifiedFailure,\n\t\tisGenericRunnerFailure: false,\n'
         '\t\tisProviderTimeout: failoverFacts.reason === "timeout" && failoverFacts.code !== "incomplete_tool_call"'),
        ('\treturn markAgentRunFailureReplyPayload({\n\t\ttext: externalRunFailureReply.text,\n'
         '\t\t...externalRunFailureReply.presentation ? { presentation: externalRunFailureReply.presentation } : {}\n\t});',
         '\tconst payload = {\n\t\ttext: externalRunFailureReply.text,\n'
         '\t\t...externalRunFailureReply.presentation ? { presentation: externalRunFailureReply.presentation } : {}\n\t};\n'
         '\treturn markAgentRunFailureReplyPayload(externalRunFailureReply.isProviderTimeout ? markSyntheticOwnerFailure(payload) : payload);'),
    ),
    "agent-runner-run-3xhrTB12.mjs": (
        "5344d4c454b85aea9255f33a267df9100a23c4aa8a6a68cdd9e457025972534c",
        _import("allowMissingOwnerReply, isOwnerPrivateTelegramZeus, markSyntheticOwnerFailure, ownerFailurePresentation"),
        ('\tif (knownFailurePayload) {',
         '\tconst suppressKnownFailure = knownFailurePayload && !ownerFailurePresentation(knownFailurePayload) && !isHeartbeat &&\n'
         '\t\tcontext.userTurnAccepted && !replyOperation.abortSignal.aborted && isOwnerPrivateTelegramZeus(context.followupRun, context.cfg);\n'
         '\tif (knownFailurePayload && !suppressKnownFailure) {'),
        ('\t\treturn returnWithQueuedFollowupDrain(buildTerminalAgentRunFailureReplyPayload({\n\t\t\treplyExpectation,',
         '\t\tif (context.userTurnAccepted && isOwnerPrivateTelegramZeus(context.followupRun, context.cfg)) {\n'
         '\t\t\tconst state = resolveReplyOperationRunState(context.opts);\n'
         '\t\t\tif (state) state.suppressTerminalFailureFallback = true;\n'
         '\t\t\tcontext.opts?.onAgentRunTerminalOutcome?.("failed");\n'
         '\t\t\treturn returnWithQueuedFollowupDrain(void 0);\n'
         '\t\t}\n\t\treturn returnWithQueuedFollowupDrain(buildTerminalAgentRunFailureReplyPayload({\n\t\t\treplyExpectation,'),
        ('const settleFailure = async (payload, isGenericRunnerFailure = false) => {',
         'const settleFailure = async (payload, isGenericRunnerFailure = false, isProviderTimeout = false) => {'),
        ('\t\t\tpayload: markAgentRunFailureReplyPayload(payload),',
         '\t\t\tpayload: markAgentRunFailureReplyPayload(isGenericRunnerFailure || isProviderTimeout ? markSyntheticOwnerFailure(payload) : payload),'),
        ('}, !failureSummary && !isContextOverflow && (externalRunFailureCandidate?.isGenericRunnerFailure ?? !turn.isHeartbeat));',
         '}, !failureSummary && !isContextOverflow && (externalRunFailureCandidate?.isGenericRunnerFailure ?? !turn.isHeartbeat), externalRunFailureCandidate?.isProviderTimeout);'),
        ('payload: buildTerminalAgentRunFailureReplyPayload({\n\t\t\t\t\tisHeartbeat,\n\t\t\t\t\treplyExpectation: terminalReplyExpectation,\n\t\t\t\t\tvisibleReplyDelivered\n\t\t\t\t})',
         'payload: markSyntheticOwnerFailure(buildTerminalAgentRunFailureReplyPayload({\n\t\t\t\t\tisHeartbeat,\n\t\t\t\t\treplyExpectation: terminalReplyExpectation,\n\t\t\t\t\tvisibleReplyDelivered\n\t\t\t\t}))'),
        ('\tawait turnAdoptionLifecycle?.onAdopted();',
         '\tconst ownerDispatchState = resolveReplyOperationRunState(opts);\n'
         '\tif (ownerDispatchState && !input.isHeartbeat && isOwnerPrivateTelegramZeus(followupRun, input.cfg)) ownerDispatchState.acceptedOwnerPrivateTelegramZeus = true;\n'
         '\tawait turnAdoptionLifecycle?.onAdopted();'),
        ('\t\treturn returnWithQueuedFollowupDrain(runOutcome.outcome.kind === "rejected" ? markPostCompactionModelFailurePayload',
         '\t\tif (runOutcome.outcome.kind === "rejected" && !input.isHeartbeat && isOwnerPrivateTelegramZeus(followupRun, input.cfg) && !ownerFailurePresentation(runOutcome.outcome.payload)) {\n'
         '\t\t\tif (ownerDispatchState) ownerDispatchState.suppressTerminalFailureFallback = true;\n'
         '\t\t\treturn returnWithQueuedFollowupDrain(void 0);\n'
         '\t\t}\n\t\treturn returnWithQueuedFollowupDrain(runOutcome.outcome.kind === "rejected" ? markPostCompactionModelFailurePayload'),
        ('\t\t\tuserTurnAccepted: followupRun.userTurnTranscriptRecorder?.hasPersisted() === true,',
         '\t\t\tuserTurnAccepted: replyOperationRunState?.acceptedOwnerPrivateTelegramZeus === true || followupRun.userTurnTranscriptRecorder?.hasPersisted() === true,\n'
         '\t\t\tcfg,\n\t\t\tfollowupRun,\n\t\t\topts: runOpts,'),
        # Both reply paths reconstruct completion independently of the SDK.
        # Only relax a missing reply, never replace delivery or pending work.
        ('\tif (replyOperationRunState) replyOperationRunState.replyCompletion = completion;\n\tconst onDeliveredTerminalDuplicate',
         '\tconst ownerReplyPolicy = !isHeartbeat && isOwnerPrivateTelegramZeus(followupRun, cfg);\n'
         '\tconst suppressTerminalFailure = ownerReplyPolicy && Boolean(terminalFailurePayload);\n'
         '\tif (suppressTerminalFailure && replyOperationRunState) replyOperationRunState.suppressTerminalFailureFallback = true;\n'
         '\tif (completion.outcome === "missing" && (suppressTerminalFailure || ownerReplyPolicy && followupRun.strandedReplyRetry === true || !terminalFailurePayload && runResult.meta?.pantheonIntentionalSilence === true)) completion = resolveReplyCompletion("optional", "empty");\n'
         '\tif (replyOperationRunState) replyOperationRunState.replyCompletion = completion;\n\tconst onDeliveredTerminalDuplicate'),
        ('Boolean(terminalFailurePayload && completion.outcome',
         'Boolean(!suppressTerminalFailure && terminalFailurePayload && completion.outcome'),
        ('\tconst waitingStatusPayload = terminalFailurePayload ? void 0 : buildWaitingStatusPayload({',
         '\tconst waitingStatusPayload = terminalFailurePayload || ownerReplyPolicy && !continuationOwner ? void 0 : buildWaitingStatusPayload({'),
        ('\tif (completion.outcome !== "delivered" && payloadArray.length === 0',
         '\tconst presentablePayloads = ownerReplyPolicy ? payloadArray.map(ownerFailurePresentation).filter(Boolean) : payloadArray;\n'
         '\tif (completion.outcome !== "delivered" && presentablePayloads.length === 0'),
        ('[...fallbackNoticePayloads, ...payloadArray] : payloadArray).filter(isPayloadLaneEnabled)',
         '[...fallbackNoticePayloads, ...presentablePayloads] : presentablePayloads).filter(isPayloadLaneEnabled)'),
        ('\t\tif (!sessionKey || !storePath || followupRun.strandedReplyRetry !== true) return;',
         '\t\tif (ownerReplyPolicy || !sessionKey || !storePath || followupRun.strandedReplyRetry !== true) return;'),
        ('\tconst terminalReplyExpectation = resolveFollowupReplyExpectation(turn.queued, turn.config);\n\tconst isInteractive =',
         '\tconst ownerReplyPolicy = isOwnerPrivateTelegramZeus(turn.queued, turn.config);\n'
         '\tconst terminalReplyExpectation = resolveFollowupReplyExpectation(turn.queued, turn.config);\n\tconst isInteractive ='),
        ('\tif (execution.outcome.kind === "rejected") {\n\t\tif (!isInteractive)',
         '\tif (execution.outcome.kind === "rejected") {\n'
         '\t\tif (!isInteractive || ownerReplyPolicy && !ownerFailurePresentation(execution.outcome.payload))'),
        ('\tconst completedSourceDelivery = hasCompletedSourceReplyDeliveryEvidence(result);',
         '\tif (completion.outcome === "missing" && !accounting.terminalFailurePayload && result.meta?.pantheonIntentionalSilence === true) completion = resolveReplyCompletion("optional", "empty");\n'
         '\tconst completedSourceDelivery = hasCompletedSourceReplyDeliveryEvidence(result);'),
        ('let payloads = preparePayloads(accounting.payloadArray, {',
         'let payloads = preparePayloads(ownerReplyPolicy ? accounting.payloadArray.map(ownerFailurePresentation).filter(Boolean) : accounting.payloadArray, {'),
        ('\t} else if (emptyInteractiveReplyPayload && !hasTerminalReply) {',
         '\t} else if (emptyInteractiveReplyPayload && !hasTerminalReply && ownerReplyPolicy) {\n'
         '\t\tcompletion = resolveReplyCompletion("optional", "empty");\n'
         '\t\tif (replyOperationRunState) replyOperationRunState.replyCompletion = completion;\n'
         '\t} else if (emptyInteractiveReplyPayload && !hasTerminalReply) {'),
        ('\tif (recovery.kind === "diagnostic") {\n\t\tconst [payload]',
         '\tif (recovery.kind === "diagnostic" && !ownerReplyPolicy) {\n\t\tconst [payload]'),
        ('const waitingStatusPayload = accounting.terminalFailurePayload ? void 0 : buildWaitingStatusPayload(waitingStatusParams);',
         'const waitingStatusPayload = accounting.terminalFailurePayload || ownerReplyPolicy && !(waitingStatusParams.continuationPending && hasCompletionMessageSessionSpawn(result.acceptedSessionSpawns)) ? void 0 : buildWaitingStatusPayload(waitingStatusParams);'),
        ('const fallbackPayload = accounting.terminalFailurePayload ? isInteractive',
         'const fallbackPayload = accounting.terminalFailurePayload ? !ownerReplyPolicy && isInteractive'),
        (' : waitingStatusPayload ?? buildEmptyInteractiveReplyPayload({ completion });',
         ' : waitingStatusPayload ?? (ownerReplyPolicy ? void 0 : buildEmptyInteractiveReplyPayload({ completion }));'),
        ('if (recovery.kind === "diagnostic") finalPayloads = [...finalPayloads, recovery.payload];',
         'if (recovery.kind === "diagnostic" && !isOwnerPrivateTelegramZeus(followupRun, cfg)) finalPayloads = [...finalPayloads, recovery.payload];'),
        ('if (!enqueueFollowupRun(queueKey, recovery.run, resolvedQueue, "none", runFollowupTurn, false, { position: "front" }))',
         'if (!enqueueFollowupRun(queueKey, recovery.run, resolvedQueue, "none", runFollowupTurn, false, { position: "front" }) && !isOwnerPrivateTelegramZeus(followupRun, cfg))'),
        ('payloads: [buildStrandedReplyDeliveryFailurePayload()]',
         'payloads: isOwnerPrivateTelegramZeus(turn.queued, turn.config) ? [] : [buildStrandedReplyDeliveryFailurePayload()]'),
        (
            "\t\t\t\t...buildFallbackCandidateTurnParams(params),\n\t\t\t\tcontextWindow:",
            "\t\t\t\t...buildFallbackCandidateTurnParams(params),\n"
            "\t\t\t\t[allowMissingOwnerReply]: !turn.isHeartbeat && !turn.followupRun.strandedReplyRetry && isOwnerPrivateTelegramZeus(turn.followupRun, params.runtimeConfig),\n"
            "\t\t\t\tpantheonPhotoTurn: turn.followupRun.pantheonPhotoTurn,\n\t\t\t\tcontextWindow:",
        ),
        (
            "\tconst effectiveShouldSteer = !isHeartbeat && !resetTriggered && shouldSteer;\n"
            "\tconst effectiveShouldFollowup = !resetTriggered && shouldFollowup;",
            "\tconst effectiveShouldSteer = !followupRun.pantheonPhotoTurn && !isHeartbeat && !resetTriggered && shouldSteer;\n"
            "\tconst effectiveShouldFollowup = !resetTriggered && (shouldFollowup || Boolean(followupRun.pantheonPhotoTurn));",
        ),
        (
            "if (!sessionKey || opts?.isHeartbeat || params.resetTriggered || opts?.messageInjectionDisposition",
            "if (followupRun.pantheonPhotoTurn || !sessionKey || opts?.isHeartbeat || params.resetTriggered || opts?.messageInjectionDisposition",
        ),
    ),
    "drain-DDt6hWoF.mjs": (
        "3f3b0c5f5795e929ddaa31a4f793b2d9324a402625bf453c85561f0225c5104e",
        _import("unavailablePhotoNotice"),
        (
            "\t\toperatorAuthority: source.operatorAuthority,\n\t\tpersonalBootstrapEligible:",
            "\t\toperatorAuthority: source.operatorAuthority,\n"
            "\t\t...source.pantheonPhotoTurn ? { pantheonPhotoTurn: source.pantheonPhotoTurn, disableCollectBatching: true } : {},\n"
            "\t\tpersonalBootstrapEligible:",
        ),
        (
            "async function runSyntheticOverflowSummary(params) {\n",
            "async function runSyntheticOverflowSummary(params) {\n"
            "\tconst photos = params.sources.flatMap((source) => source.pantheonPhotoTurn ?? []);\n"
            "\tif (photos.length) params = {\n"
            "\t\t...params,\n"
            "\t\tprompt: `${unavailablePhotoNotice}\\n\\n${params.prompt}`\n"
            "\t};\n",
        ),
        (
            "\t\tprompt: params.prompt,\n\t\tsourceTurnId: runtimeMetadata.sourceTurnId,",
            "\t\tprompt: params.prompt,\n"
            "\t\t...photos.length ? { pantheonPhotoTurn: { captions: photos.flatMap((photo) => photo.captions), factIndexes: [] }, disableTools: true } : {},\n"
            "\t\tsourceTurnId: runtimeMetadata.sourceTurnId,",
        ),
        (
            "\t\tdisableTools: runtimeMetadata.disableTools,\n\t\tqueuedFollowupReplyDisposition:",
            "\t\tdisableTools: photos.length ? true : runtimeMetadata.disableTools,\n\t\tqueuedFollowupReplyDisposition:",
        ),
    ),
    "embedded-agent-BgECZgbU.mjs": (
        "cdbef6f9013548d66f1786e842406528cc0196dda9c28faa41ae596abdc2f402",
        ('import ', 'import { pinRun } from "./pantheon-agent-profiles.mjs";\n'
         'import { allowMissingOwnerReply, intentionalSilence, markSyntheticOwnerFailure } from "./pantheon-native-images.mjs";\nimport '),
        ('const terminalPayloads = input.incompleteTurnText !== void 0 ? [{\n\t\ttext: input.terminalToolPresentation',
         'const terminalPayloads = input.incompleteTurnText !== void 0 ? [markSyntheticOwnerFailure({\n\t\ttext: input.terminalToolPresentation'),
        ('\t}] : error ? input.payloadsForTerminalPath',
         '\t}, input.terminalToolPresentation)] : error ? input.payloadsForTerminalPath'),
        (' : input.terminalPrepared.payloadsWithToolMedia || [], {\n\t\t\ttext: timeoutText,\n\t\t\tisError: true\n\t\t}],',
         ' : input.terminalPrepared.payloadsWithToolMedia || [], markSyntheticOwnerFailure({\n\t\t\ttext: timeoutText,\n\t\t\tisError: true\n\t\t})],'),
        ('\t\tterminalReplyExpectation: resolveReplyExpectation(input.runParams),',
         '\t\tterminalReplyExpectation: input.runParams[allowMissingOwnerReply] && terminalAssistant?.stopReason === "stop" && !input.hasTerminalToolPresentation ? "optional" : resolveReplyExpectation(input.runParams),'),
        ('\t\tterminalReplyExpectation: input.settledTurnFinalizationOutcome === "silent-fallback" ? "optional" : resolveReplyExpectation(runParams),',
         '\t\tterminalReplyExpectation: input.settledTurnFinalizationOutcome === "silent-fallback" || runParams[allowMissingOwnerReply] && input.attemptAssistant?.stopReason === "stop" && !input.readTerminalToolPresentation() ? "optional" : resolveReplyExpectation(runParams),'),
        # silent-empty also covers upstream optional turns and recovery fallbacks.
        ('{ terminalReplyKind: "silent-empty" }',
         '{ terminalReplyKind: "silent-empty", ...intentionalSilence(input.attempt) ? { pantheonIntentionalSilence: true } : {} }'),
        ('\tconst config = resolveEmbeddedRunConfig(internalParamsInput);',
         '\tinternalParamsInput = pinRun(internalParamsInput, internalParamsInput.config);\n'
         '\tconst config = resolveEmbeddedRunConfig(internalParamsInput);'),
        (
            "\t\t\tcurrentInboundContext: params.currentInboundContext,",
            "\t\t\tcurrentInboundContext: params.currentInboundContext,\n"
            "\t\t\tpantheonProfile: params.pantheonProfile,\n"
            "\t\t\tpantheonPhotoTurn: params.pantheonPhotoTurn,",
        ),
    ),
    "builtin-openclaw-4RNo5CR8.mjs": (
        "908ca851d3c7346cc91e1f24a35ba330f84f26e28c1f500cb231dd2b07b888b0",
        ('import ', 'import { profileOptions } from "./pantheon-agent-profiles.mjs";\n'
         'import { createNativePhotoHandoff, isNativePhotoProvenance, isPhotoRequiredProvenance, photoReceiptTool, unavailablePhotoNotice } from "./pantheon-native-images.mjs";\nimport '),
        ('\t\t\tlet boundTools = allTools;',
         '\t\t\tconst receipt = photoReceiptTool(params.setup.sessionAgentId, attempt.inputProvenance, attempt.config);\n'
         '\t\t\tif (receipt && allTools.some(tool => tool.name === "exec")) allTools.push(receipt);\n'
         '\t\t\tlet boundTools = allTools;'),
        ('\t\treturn streamFn(model, context, providerOptions);',
         '\t\treturn streamFn(model, context, profileOptions(attempt, input.sessionAgentId, model, providerOptions));'),
        (
            "\tlet params = input;\n\tconst runAbortController = new AbortController();",
            "\tconst runAbortController = new AbortController();\n"
            "\tconst photoHandoff = input.pantheonPhotoTurn ? createNativePhotoHandoff(input.pantheonPhotoTurn, runAbortController.signal) : void 0;\n"
            "\tlet params = photoHandoff ? { ...input, pantheonPhotoHandoff: photoHandoff } : input;",
        ),
        (
            "\t\t\tconst codingToolOptions = {\n",
            "\t\t\tconst codingToolOptions = {\n"
            "\t\t\t\tpantheonNativePhotoHandoff: attempt.pantheonPhotoHandoff?.read,\n",
        ),
        (
            "\t\t\tsetLeasedSteering: (lease) => {\n\t\t\t\tleasedSteering = lease;",
            "\t\t\tsetLeasedSteering: (lease) => {\n\t\t\t\tif (lease) attempt.pantheonPhotoHandoff?.invalidate();\n\t\t\t\tleasedSteering = lease;",
        ),
        (
            "\t\tconst reserveTokens = settingsManager.getCompactionReserveTokens();\n\t\tconst terminal = projectAgentRunAttemptTerminal(input.state.terminal);",
            "\t\tawait attempt.pantheonPhotoHandoff?.capture(imageResult, attempt.skipPreparedUserTurnMessage ? void 0 : attempt.userTurnTranscriptRecorder);\n"
            "\t\tattempt.pantheonImages = imageResult.images;\n"
            "\t\tif (!skipPromptSubmission && isNativePhotoProvenance(attempt.inputProvenance)) {\n"
            "\t\t\tconst recorded = await attempt.userTurnTranscriptRecorder?.resolveMessage();\n"
            "\t\t\tconst photoIndexes = (recorded ? readPersistedMediaFacts(recorded) ?? [] : []).flatMap((fact, index) => isImageMediaFact(fact) ? [index] : []);\n"
            "\t\t\tif (!photoIndexes.length || imageResult.failedMediaCount > 0 || imageResult.images.length !== photoIndexes.length ||\n"
            "\t\t\t\tphotoIndexes.some((index) => !imageResult.imageFactIndexes.includes(index))) throw new Error(unavailablePhotoNotice);\n"
            "\t\t} else if (!skipPromptSubmission && isPhotoRequiredProvenance(preparedUserTurnMessage?.provenance) && !attempt.pantheonPhotoHandoff) throw new Error(unavailablePhotoNotice);\n"
            "\t\tconst photoPrompt = attempt.pantheonPhotoHandoff?.projectPrompt(promptContext.promptForModel);\n"
            "\t\tconst reserveTokens = settingsManager.getCompactionReserveTokens();\n\t\tconst terminal = projectAgentRunAttemptTerminal(input.state.terminal);",
        ),
        (
            "\t\t\tmodelPrompt: promptContext.promptForModel,",
            "\t\t\tmodelPrompt: photoPrompt ?? promptContext.promptForModel,\n"
            "\t\t\tpreferModelPrompt: photoPrompt !== void 0,\n"
            "\t\t\tphotoUnavailable: attempt.pantheonPhotoHandoff?.photoUnavailable,",
        ),
        (
            'if (!canInjectMessage()) throw new Error("active session is finalizing");\n\t\tactiveQueueAdmissions++;',
            'if (!canInjectMessage()) throw new Error("active session is finalizing");\n'
            "\t\tattempt.pantheonPhotoHandoff?.invalidate();\n\t\tactiveQueueAdmissions++;",
        ),
        (
            "\t\tconst resolveCleanupReason = () => {",
            "\t\tphotoHandoff?.invalidate();\n\t\tconst resolveCleanupReason = () => {",
        ),
    ),
    "attempt-system-prompt-prepare-BFRZxKas.mjs": (
        "07c7c64b6a38383174267e4d2029b4574c4278dcace36931d53b9729e4b6ca58",
        _import("unavailablePhotoNotice"),
        (
            "\tif (params.modelPrompt?.trim() && params.text === params.transcriptPrompt) return params.modelPrompt;",
            "\tif (params.modelPrompt?.trim() && (params.preferModelPrompt || params.text === params.transcriptPrompt)) return params.modelPrompt;",
        ),
        (
            "\t\t\t\tlet text = frozen ?? (firstText === void 0 ? void 0 : resolveModelPromptText({",
            "\t\t\t\tif (params.photoUnavailable && frozen !== void 0) throw new Error(unavailablePhotoNotice);\n"
            "\t\t\t\tlet text = frozen ?? (firstText === void 0 && !params.preferModelPrompt ? void 0 : resolveModelPromptText({",
        ),
        (
            "\t\tmodelPrompt: input.modelPrompt,\n\t\tprependContext: input.prependContext,",
            "\t\tmodelPrompt: input.modelPrompt,\n\t\tpreferModelPrompt: input.preferModelPrompt,\n"
            "\t\tphotoUnavailable: input.photoUnavailable,\n\t\tprependContext: input.prependContext,",
        ),
    ),
    "sessions-spawn-tool-COq67gBu.mjs": (
        "c8f3c08ae3b57dd073a2334ac28afbbafe20abc437d1a2ae1a96e0f371ec772b",
        _import("photoCaptionStart, photoDispatchMessage, photoTargetAgent"),
        (
            "\t\t\tconst message = readSessionsSendMessage(params);\n\t\t\tconst mode = readSessionsSendMode(params);",
            "\t\t\tlet photo;\n"
            "\t\t\ttry {\n\t\t\t\tphoto = opts?.pantheonNativePhotoHandoff?.();\n"
            "\t\t\t} catch (error) {\n\t\t\t\treturn sendFailure(\"forbidden\", formatErrorMessage(error));\n\t\t\t}\n"
            "\t\t\tconst message = photo ? photo.message : readSessionsSendMessage(params);\n"
            "\t\t\tconst mode = photo ? \"followup\" : readSessionsSendMode(params);\n"
            "\t\t\tconst photoAgent = photo && photoTargetAgent(params.sessionKey);\n"
            "\t\t\tif (photo && (!photoAgent || params.timeoutSeconds !== 0 || params.mode !== void 0 && params.mode !== \"followup\" || params.label !== void 0 || params.agentId !== void 0 || params.watch === true || opts.senderIsOwner !== true || opts.agentChannel !== \"telegram\" || opts.agentSessionKey !== \"agent:zeus:main\")) return sendFailure(\"forbidden\", \"Photo hand-offs require the Telegram owner, an exact specialist session key, and timeoutSeconds: 0 in followup mode.\");",
        ),
        (
            "\t\t\tconst requesterSessionEntry = requesterSession.store[requesterSession.canonicalKey];",
            "\t\t\tif (photo && (resolvedKey !== params.sessionKey || visibleSession.key !== params.sessionKey || targetAgentId !== photoAgent || requesterAgentId !== \"zeus\" || requesterSessionKey !== \"agent:zeus:main\")) return sendFailure(\"forbidden\", \"Could not verify the exact photo hand-off endpoints.\");\n"
            "\t\t\tconst requesterSessionEntry = requesterSession.store[requesterSession.canonicalKey];",
        ),
        (
            '\t\t\t\t\t\tsourceTool: "sessions_send",\n\t\t\t\t\t\t...requesterIsSubagent',
            '\t\t\t\t\t\tsourceTool: "sessions_send",\n'
            '\t\t\t\t\t\t...photo ? { sourcePromptPrefix: photoCaptionStart } : {},\n'
            '\t\t\t\t\t\t...photo?.instructionId ? { telegramInstructionId: photo.instructionId } : {},\n'
            '\t\t\t\t\t\t...requesterIsSubagent',
        ),
        (
            "\t\t\t\t\tlet dispatchMessage = annotateInterSessionPromptText(message, inputProvenance);",
            "\t\t\t\t\tlet dispatchMessage = photo ? photoDispatchMessage(photo, inputProvenance) : annotateInterSessionPromptText(message, inputProvenance);",
        ),
        (
            "\t\t\t\t\tif (!targetAcpMeta && targetSessionEntry?.status === \"interrupted\"",
            "\t\t\t\t\tif (photo && (requesterIsSubagent || targetAcpMeta || targetSession.canonicalKey !== params.sessionKey || targetSession.agentId !== photoAgent || isSubagentSessionFromEntry(targetSession.canonicalKey, targetSessionEntry, targetAcpMeta))) return sendFailure(\"forbidden\", \"The photo hand-off target is not an exact native specialist session.\");\n"
            "\t\t\t\t\tif (!targetAcpMeta && targetSessionEntry?.status === \"interrupted\"",
        ),
        (
            "\t\t\t\t\t\t\tassertSourceCurrent: opts?.assertSourceCurrent,\n"
            "\t\t\t\t\t\t\tassertAccessCurrent: access.assertCurrent,",
            "\t\t\t\t\t\t\tassertSourceCurrent: photo ? () => {\n"
            "\t\t\t\t\t\t\t\tphoto.assertCurrent();\n"
            "\t\t\t\t\t\t\t\topts?.assertSourceCurrent?.();\n"
            "\t\t\t\t\t\t\t} : opts?.assertSourceCurrent,\n"
            "\t\t\t\t\t\t\tassertAccessCurrent: access.assertCurrent,",
        ),
        (
            "\t\t\t\t\t\t\t\treturn targetEndpoint();\n\t\t\t\t\t\t\t} : void 0",
            "\t\t\t\t\t\t\t\tif (photo && (targetAcpMeta || isSubagentSessionFromEntry(targetSession.canonicalKey, targetSessionEntry, targetAcpMeta))) throw new Error(\"The photo hand-off target is no longer native.\");\n"
            "\t\t\t\t\t\t\t\treturn targetEndpoint();\n\t\t\t\t\t\t\t} : void 0",
        ),
        (
            "\t\t\t\t\t\t\tmessage: dispatchMessage,\n\t\t\t\t\t\t\tagentId: targetAgentId,",
            "\t\t\t\t\t\t\tmessage: dispatchMessage,\n"
            "\t\t\t\t\t\t\t...photo ? { attachments: photo.attachments } : {},\n"
            "\t\t\t\t\t\t\tagentId: targetAgentId,",
        ),
        (
            "\tconst active = await trySessionsSendActiveRunDelivery(params, options.ownChild);",
            "\tconst active = params.sendParams.attachments ? {} : await trySessionsSendActiveRunDelivery(params, options.ownChild);",
        ),
    ),
    "agent-turn-service-BFCTTTQP.mjs": (
        "659a96a51f46afb102c5e94bc202280a0ebfd1c9910b2829c6e5bb84011277a3",
        _import("hasCompletePhotoPersistence, isNativePhotoDispatch, isNativePhotoProvenance, unavailablePhotoNotice"),
        (
            "\tif (params.normalizedAttachments.length > 0) {\n\t\tparams.assertAdmissionCurrent?.();",
            "\tconst photoRequired = isNativePhotoProvenance(params.inputProvenance);\n"
            "\tif (photoRequired && (!isNativePhotoDispatch(content.message, params.inputProvenance) || !supportsInlineImages ||\n"
            "\t\t!params.normalizedAttachments.length || params.normalizedAttachments.length !== params.request.attachments?.length)) {\n"
            "\t\tparams.respond(false, void 0, errorShape(ErrorCodes.INVALID_REQUEST, unavailablePhotoNotice));\n"
            "\t\treturn;\n\t}\n"
            "\tif (params.normalizedAttachments.length > 0) {\n\t\tparams.assertAdmissionCurrent?.();",
        ),
        (
            "\t\t\tcontent.message = content.message.trim();",
            "\t\t\tif (photoRequired && content.imageOrder.length !== params.normalizedAttachments.length) {\n"
            "\t\t\t\tawait discardPreparedInboundMedia(content.offloadedRefs, params.context.logGateway);\n"
            "\t\t\t\tthrow new Error(unavailablePhotoNotice);\n"
            "\t\t\t}\n"
            "\t\t\tcontent.message = content.message.trim();",
        ),
        (
            "\t\tif (params.resolvedSessionKey && !params.suppressVisibleSessionEffects && !suppressPromptPersistence) {",
            "\t\tconst photoRequired = isNativePhotoProvenance(params.inputProvenance);\n"
            "\t\tif (photoRequired && (!params.resolvedSessionKey || params.suppressVisibleSessionEffects || suppressPromptPersistence)) throw new Error(unavailablePhotoNotice);\n"
            "\t\tif (params.resolvedSessionKey && !params.suppressVisibleSessionEffects && !suppressPromptPersistence) {",
        ),
        (
            '\t\t\tcreatedMediaIds = persistedMedia.entries.filter((entry) => entry.imageKind === "inline").map((entry) => entry.id);',
            '\t\t\tcreatedMediaIds = persistedMedia.entries.filter((entry) => entry.imageKind === "inline").map((entry) => entry.id);\n'
            "\t\t\tif (photoRequired && !hasCompletePhotoPersistence(persistedMedia, params.request.attachments.length)) throw new Error(unavailablePhotoNotice);",
        ),
    ),
    "main-session-recovery-checkpoint-CBR10hoj.mjs": (
        "b50919c65eac8530d53db3fad7a4ac76a0a46a9275ee4ebffb75a74d920e27c5",
        _import("isPhotoRequiredProvenance"),
        (
            "function selectMainSessionRecoveryCheckpoint(visit) {\n\tlet replaySafe = false;",
            "function selectMainSessionRecoveryCheckpoint(visit, sourceRunId) {\n"
            "\tlet latestPhotoRequired = false;\n"
            "\tlet sourcePhotoRequired;\n"
            "\tlet replaySafe = false;",
        ),
        (
            "\t\t\tconst provenance = normalizeInputProvenance(asOptionalRecord(message)?.provenance);\n"
            "\t\t\tif (!isMainSessionRestartRecoveryInputProvenance(provenance)) {",
            "\t\t\tconst record = asOptionalRecord(message);\n"
            "\t\t\tconst provenance = normalizeInputProvenance(record?.provenance);\n"
            "\t\t\tif (!isMainSessionRestartRecoveryInputProvenance(provenance)) {\n"
            "\t\t\t\tconst photoRequired = isPhotoRequiredProvenance(provenance);\n"
            "\t\t\t\tconst inputId = record?.idempotencyKey;\n"
            "\t\t\t\tif (sourceRunId && (inputId === sourceRunId || inputId === `${sourceRunId}:user`)) sourcePhotoRequired = photoRequired;\n"
            "\t\t\t\tif (!inputId?.endsWith?.(\":late-media\")) latestPhotoRequired = photoRequired;",
        ),
        (
            "\t\treplaySafe,\n\t\tsource\n",
            "\t\treplaySafe,\n\t\tsource,\n\t\tphotoRequired: sourcePhotoRequired ?? latestPhotoRequired\n",
        ),
    ),
    "session-transcript-summary-DzHZunuW.mjs": (
        "e2e533de40dee98d497206c36761506d6a9c419e6a196971b5bff663d3b0ac15",
        (
            "\t\t\tcheckpoint: selectMainSessionRecoveryCheckpoint(visit)",
            "\t\t\tcheckpoint: selectMainSessionRecoveryCheckpoint(visit, query.sourceRunId)",
        ),
    ),
    "main-session-restart-recovery-Bw1dcc1z.mjs": (
        "90f60f3988792ebaf350db7fada6ec21ca213bc2a35da7d77272c97c3663e64f",
        (
            'async function readMainSessionRecoveryCheckpoint(scope) {\n\tconst { checkpoint } = await readSessionTranscriptSummaryAsync(scope, { kind: "recovery-checkpoint" });',
            'async function readMainSessionRecoveryCheckpoint(scope, sourceRunId) {\n\tconst { checkpoint } = await readSessionTranscriptSummaryAsync(scope, { kind: "recovery-checkpoint", sourceRunId });',
        ),
        (
            "\t\t\tlet replaySafeCheckpoint;\n\t\t\tlet source;",
            "\t\t\tlet replaySafeCheckpoint;\n\t\t\tlet source;\n\t\t\tlet photoRequired;",
        ),
        (
            "\t\t\t\tconst checkpoint = await readMainSessionRecoveryCheckpoint(transcriptScope);\n\t\t\t\tsource = checkpoint.source;",
            "\t\t\t\tconst checkpoint = await readMainSessionRecoveryCheckpoint(transcriptScope, expectedRecoverySourceRunId ?? readInterruptedRunId(entry));\n"
            "\t\t\t\tphotoRequired = checkpoint.photoRequired;\n"
            "\t\t\t\tsource = checkpoint.source;",
        ),
        (
            '\t\t\tif (!harnessCompletion && entry.restartRecoverySourceIngress === "internal" && expectedRecoverySourceRunId?.startsWith("announce:requester-settle:")) try {',
            "\t\t\tif (photoRequired) {\n"
            "\t\t\t\tconst settlement = await finishDelegatedRestartRecovery({\n"
            "\t\t\t\t\t...target,\n"
            "\t\t\t\t\tcfg: params.cfg,\n"
            "\t\t\t\t\tentry,\n"
            "\t\t\t\t\tgatewayRuntime: params.gatewayRuntime,\n"
            "\t\t\t\t\tobservation: recoveryView.observation,\n"
            '\t\t\t\t\treason: "the original Telegram photo binding was lost; please provide the missing details in text"\n'
            "\t\t\t\t});\n"
            '\t\t\t\tif (settlement === "settled" || settlement === "tombstoned") {\n'
            "\t\t\t\t\tparams.handledSessionKeys.add(resumeDedupeKey);\n"
            '\t\t\t\t\tdecision = { decision: "settled", reason: "photo_binding_unavailable", nextOwner: "none" };\n'
            "\t\t\t\t\tresult.settled++;\n"
            '\t\t\t\t} else if (settlement === "notice_failed") result.failed++;\n'
            '\t\t\t\telse skip("state_changed");\n'
            "\t\t\t\tcontinue;\n"
            "\t\t\t}\n"
            '\t\t\tif (!harnessCompletion && entry.restartRecoverySourceIngress === "internal" && expectedRecoverySourceRunId?.startsWith("announce:requester-settle:")) try {',
        ),
    ),
}


def _read_pristine_file(path: Path) -> bytes:
    metadata = path.lstat()
    if not S_ISREG(metadata.st_mode) or metadata.st_nlink != 1:
        raise ValueError(f"Native image patch requires a regular file with one hard link: {path}")
    return path.read_bytes()


def patch_openclaw(package: Path) -> None:
    dist = package / "dist"
    for directory in (package, dist):
        if not S_ISDIR(directory.lstat().st_mode):
            raise ValueError(f"Native image patch requires a real directory: {directory}")
    version = json.loads(_read_pristine_file(package / "package.json")).get("version")
    if version != VERSION:
        raise ValueError(f"Native image patch requires OpenClaw {VERSION}; found {version!r}")
    staged = {}
    for name, (digest, *replacements) in PATCHES.items():
        path = dist / name
        data = _read_pristine_file(path)
        if sha256(data).hexdigest() != digest:
            raise ValueError(f"Native image patch rejected non-pristine OpenClaw chunk: {name}")
        pristine = text = data.decode("utf-8")
        for anchor, replacement in replacements:
            if anchor == "import ":
                anchor = pristine.partition("\n")[0] + "\n"
                if not anchor.startswith("import "):
                    raise ValueError(f"Native image import anchor drifted in {name}")
                replacement = replacement.removesuffix("import ") + anchor
            if pristine.count(anchor) != 1 or text.count(anchor) != 1:
                raise ValueError(f"Native image anchor is not unique in {name}: {anchor!r}")
            text = text.replace(anchor, replacement, 1)
        staged[path] = text.encode("utf-8")
    helpers = {dist / name: Path(__file__).with_name(source).read_bytes() for name, source in HELPERS.items()}
    for path in helpers:
        if path.exists() or path.is_symlink():
            raise FileExistsError(path)
    for path, data in helpers.items():
        with path.open('xb') as stream:
            stream.write(data)
    for path, data in staged.items():
        path.write_bytes(data)
