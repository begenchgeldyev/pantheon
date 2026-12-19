# Separate subscription preferences from removal of shared authorization

Stopping tracking is reversible, but deleting a server connection can break
other clients of the same proxy and require a new sign-in. Allow text or voice
to initiate removal, but require a separate, single-use Telegram button from
the owner in Zeus's private chat, bound to the exact connection and prompt
after a shared-use warning. A narrow account operation must recheck that no
agent still uses the connection; the extra interaction keeps a transcription
error, stale decision or repeated update from deleting a live authorization.
