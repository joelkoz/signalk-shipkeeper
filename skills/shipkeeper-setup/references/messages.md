# Messages, emails and photos

Ask only for conversations with people who worked on the boat, and leave personal ones out.

## What they are worth

- "All done, ready to go" often gives the real service date. The invoice may be weeks later.
- They show why a part was replaced, what went wrong, and what was agreed but never done. A message that reports a fault is no service. Ask how it ended, and enter it as in `incidents.md`.
- A message is weaker evidence than an invoice. A plan, such as "I'll come Friday", is not a service. If only a message says that a job was done, check it with the owner.

## Saving a conversation

Keep it easy for the owner: one export for each conversation, and you do the rest. Menus change, so if a step doesn't match what the owner sees, look up the current one.

| Where | How |
|---|---|
| Messages on a Mac | See the steps below. Texts from an iPhone appear on the Mac if Messages in iCloud or Text Message Forwarding is on. |
| WhatsApp on an iPhone | Open the chat, tap the name at the top, then **Export chat**, with media |
| WhatsApp on Android | Open the chat, then **More options > More > Export chat > Include media**. Only the most recent media is included. |
| Mail on a Mac | Select the messages, then **File > Export as PDF** |
| Outlook on Windows | Open the message, choose **Print**, then **Microsoft Print to PDF** as the printer |
| Gmail in a browser | Open the email, then **More > Download message** |

For text messages on a phone without one of these, ask for screenshots with the dates visible.

Check that the export reaches back far enough. Save email attachments separately if the export leaves them out.

### Messages on a Mac

Give the owner these steps, in this order:

1. Open the conversation with the yard or mechanic.
2. Scroll up to the very first message, so that the older ones load from iCloud.
3. If a photo doesn't show, click it to download it. Do this for each one.
4. Choose **File > Print**, then **Save as PDF** from the menu next to **PDF**.

Then check the PDF yourself. Does it go back far enough? A photo that wasn't downloaded shows only as an icon with a file name. If any are left, tell the owner which ones to click, and ask for one more PDF.

### Photos in an export

Take the pictures out of the PDF yourself. They are reduced, but usually good enough for a transcript. One that crosses a page break appears on both pages, so count it once. Previews of links and videos are pictures too.

Ask for an original only where detail matters, such as a nameplate or writing on a filter. If the owner has a folder of originals, find the right one by comparing the pictures, not the names, and look at each match yourself. On an iPhone, tap the name at the top of the conversation, then touch and hold a photo and choose **Save**. Never ask for Full Disk Access to read the message store, and don't look for a way around it.

## Keeping a transcript

If a conversation supports several records, a transcript in Markdown is easier to read than the export, and ShipKeeper shows it in the app.

- Keep the words as they are, in order, and name the speaker of each message. Mark what you left out, for example "[address left out]".
- Give only the dates and times the export shows. If you worked out a year from a weekday, say so.
- Compare it with the export before you upload it: the same messages, none missing or twice.
- Link it to every service, task and incident that rests on it.

## Photos

- **Say what you see, and ask what it is.** A photo of a leak doesn't show which fluid it is, which side of the boat, or whether it still leaks. Its file name is only a hint. If it could be a danger, ask about that first and at once, but as a question. Warn when you know.
- Look at each one at full size. It may show a serial number, or a date and hours written on a filter. One that is stored in ShipKeeper already can be looked at with `view_document`, and a part of it in more detail.
- Work on a copy, and leave the owner's originals as they are.
- Convert HEIC to JPEG, because most browsers can't show HEIC.
- Remove the GPS position, which can give away the owner's home. Keep the date taken.

### Photos inside a transcript

A transcript can show its photos where they were sent. Put each in a paragraph of its own, with a few words on what it shows:

```markdown
![Worn impeller](#/documents/<id>)
```

- Upload the photos first, because the text needs the ID of each one. With the toolkit, run `populate` with the photos, then read their IDs in `.shipkeeper/keys.json`. They stay the same on the boat.
- Settle the photos and the wording before you upload the transcript. A transcript is evidence and stays read only, and a photo that is uploaded again gets a new ID.
- Link a photo that shows work or damage to that service, task or incident too, so that it is found from there.
