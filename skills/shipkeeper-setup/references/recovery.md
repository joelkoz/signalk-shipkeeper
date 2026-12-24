# When something goes wrong

**The response was lost.** You don't know whether the write happened.

- For tools that take a `requestId`, send exactly the same call again with the same `requestId`. You get the original result and nothing happens twice.
- For the `put_` tools, read the ID back. If the record is there as you sent it, it worked. If it isn't, send it again with the same ID.
- For `upload_document`, send the same file to the same document ID again.

**The call was refused.** The error has a `code`, a `message` and often `fields`.

| Code | Meaning |
|---|---|
| `wrongTool` | The tool is run by another one. `runWith` in the details names it. |
| `unknownTool` | There is no tool of that name. Call `describe_tools` without names to see them all. |
| `forbidden` | The account may only read. The owner has to give it Read/Write access. |
| `staleRevision` | Someone changed the record. Read it again. |
| `reviewOutdated` | The affected tasks or parts changed. Run the review again and decide on each one. |
| `conflictUnresolved` | Service evidence is waiting for a decision on this schedule. Settle it first. |
| `alreadyExists` | That ID is taken. Read it before you choose another. |
| `requestIdReused` | You changed the call but kept the `requestId`. Use a new one for a new intent. |
| `ambiguousMeterPeriod` | The meter was changed. Say which counter the reading came from, or record it as unknown. |

Don't work around a refusal by deleting and recreating a record. That loses its history.
