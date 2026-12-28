---
name: shipkeeper-start
description: Get an AI agent from nothing to a ShipKeeper setup for an owner's boat. Finds the owner's Signal K server and documents, gets an access token, connects to ShipKeeper, chooses how to enter the records, then hands over to the shipkeeper-setup skill. Use when an owner asks an agent to set up ShipKeeper.
---

# Start setting up ShipKeeper

The owner pasted a short prompt and expects you to do the work. Do as much as you can yourself, and ask only for what you can't find out. Ask one question at a time, in plain words. The owner is a boat owner, not a programmer.

Keep a notes file, `shipkeeper-setup-notes.md`, in the owner's documents folder once you know it: what you found, what was decided and which step you reached. If this session restarts, read it first and carry on from there.

## 1. Find the server and the documents

1. Ask for the address of their Signal K server, as they open it in a browser, for example `http://192.168.1.50:3000` or `https://myboat.local:3443`.
2. Check it yourself: `GET <address>/signalk` should answer with the server's version. If it doesn't, help them find the address. It is shown in the Signal K admin page, and their phone or computer must be on the boat's network or VPN.
3. Check that ShipKeeper is installed: `GET <address>/signalk-shipkeeper/` should return the webapp. If not, tell them to install it from **Appstore** in the Signal K admin page, restart the server, and tell you when it's done.
4. Ask for the folder where they put the boat's papers. If they have none, offer to make a private one on this computer. List what is in it and tell them, in one short summary, what you found: how many manuals, invoices and other files, and anything you can't read.
5. Ask where else the boat's history might be, and which sources they want help gathering. Offer to search their email through an email connector, even if you have none yet. Read [sources.md](https://raw.githubusercontent.com/joelkoz/signalk-shipkeeper/main/skills/shipkeeper-setup/references/sources.md) first. It has the question, what to offer for each source and what you need permission for. [messages.md](https://raw.githubusercontent.com/joelkoz/signalk-shipkeeper/main/skills/shipkeeper-setup/references/messages.md) says how to save texts and emails. Write the answers in the notes file. Gather into that folder. It can go on beside the next steps, but finish it before you enter past services and incidents.

## 2. Get an access token

ShipKeeper uses Signal K's own accounts. If `GET <address>/signalk/v1/api/` works without signing in and the admin page shows security as off, skip this step.

Otherwise ask the server for a token yourself, with a Signal K access request:

1. `POST <address>/signalk/v1/access/requests` with JSON `{"clientId": "<a new UUID>", "description": "ShipKeeper setup agent", "permissions": "readwrite"}`. It answers with an `href` to poll.
2. Tell the owner exactly this: open the Signal K admin page, go to **Security → Access Requests**, find **ShipKeeper setup agent**, set its permission to **Read/Write**, choose how long it lasts, and approve it.
3. Poll the `href` until its `state` is `COMPLETED`. If `accessRequest.permission` is `DENIED`, ask the owner whether they meant to.
4. Write the token straight to `~/.config/shipkeeper-token` with `chmod 600`, from a script that never prints it. Don't show it, repeat it, or put it in the notes file, the documents folder or a chat. Everything later reads that file.

If a request is answered with status 401 and the one word `Unauthorized`, it comes from Signal K and not from ShipKeeper: the token is missing, has expired or was not sent. Send it with every request, as the header `Authorization: Bearer <token>`. A token that may only read gets no tools that write. If a write tool is missing, ask the owner to change the permission.

Then call `GET <address>/signalk/v2/api/resources` with the token, and write in the notes file whether it lists `wiringDevices`. If it does, the server has the plugin signalk-wiring, whose records name places and equipment aboard. The shipkeeper-setup skill says how to start from them. Without it nothing is missing.

## 3. Choose how to enter the records

There are two ways. Recommend one, say why in a sentence, and let the owner decide.

- **Ashore first, with the setup toolkit.** You build the records in a private copy of ShipKeeper on this computer. The owner looks them over in the webapp, and nothing reaches the boat until they approve a plan. Recommend this for a first setup, for many documents or years of invoices, or when the boat's server is often out of reach. It needs macOS or Linux. On Windows, use the other way. The toolkit is meant for the setup: once the records are on the boat, changes are usually made there.
- **Directly on the boat, over MCP.** You enter records on the boat's server as you go, and the owner checks them in the webapp there. Recommend this for changes after a setup, for adding to a boat that already has records, or for a small boat with few documents.

Write the choice in the notes file.

## 4a. Ashore, with the setup toolkit

1. Check for Node.js 22.13 or later with `node --version`. If it is missing or older, help the owner install it from nodejs.org.
2. Install the toolkit: `npm install -g signalk-server signalk-shipkeeper@<the boat's ShipKeeper version>`. Read the version from the boat's plugin list, so the two match.
3. Read the toolkit's guide, `$(npm root -g)/signalk-shipkeeper/toolkit/README.md`, all of it, before going on. It is the authority on every command below.
4. Make the workspace, a new private folder such as `~/<boat name>-shipkeeper`, apart from the documents folder. Copy in the example from the toolkit's `example` folder to start from. Never put the workspace in a shared or public folder or repository.
5. `shipkeeper-setup sandbox start`, and give the owner the address it prints.
6. Fill in `setup.json` from the owner's documents, following the shipkeeper-setup skill in `$(npm root -g)/signalk-shipkeeper/skills/shipkeeper-setup/`. Its rules hold here too, and so does its table for telling an incident, a task and a service apart, in `references/incidents.md`. Where it names an MCP tool, use the matching part of `setup.json` instead. For tools that only read, use `shipkeeper-setup gaps` or the sandbox's webapp. When the equipment from the papers is in, go through the boat with the owner, system by system, as in the skill's `references/interview.md`. Mark a document `"private": true` if the owner wants it used as a source but kept off the boat.
7. After each round of changes run `shipkeeper-setup validate` and `shipkeeper-setup populate`, and fix what they report. Run `shipkeeper-setup gaps` and ask the owner about what is missing, one question at a time. Severity comes last, in one list that the owner reviews, and after it the priority, as in the skill's `references/severity.md`.
8. Ask the owner to look through the sandbox in the webapp, and to correct anything there. `populate` keeps their corrections.
9. When they are happy, run `populate` once more. It should change nothing. Then run `shipkeeper-setup plan --to <address> --token-file ~/.config/shipkeeper-token`. Show the owner what the plan will do, in plain words. Run the `apply` command it prints only after the owner says yes to that plan.
10. That usually finishes the setup. Tell the owner that later changes are best made on the boat: in the webapp, or with an agent over MCP, as in 4b. If they have only just started using ShipKeeper and find a major mistake, the setup can be run against the boat again, as under “If the boat already has records” in the toolkit's guide.

## 4b. Directly, over MCP

1. Connect this agent to `<address>/plugins/signalk-shipkeeper/mcp`, sending the token from `~/.config/shipkeeper-token` as a bearer token. Run the command yourself, reading the token from the file, so it is never shown:
   - Claude Code: `claude mcp add --transport http shipkeeper <address>/plugins/signalk-shipkeeper/mcp --header "Authorization: Bearer $(cat ~/.config/shipkeeper-token)"`
   - Codex: add `export SHIPKEEPER_TOKEN="$(cat ~/.config/shipkeeper-token)"` to the owner's shell profile, then `codex mcp add shipkeeper --url <address>/plugins/signalk-shipkeeper/mcp --bearer-token-env-var SHIPKEEPER_TOKEN`
2. The new tools appear only in a new session. Update the notes file, then ask the owner to restart you and paste the same prompt again.
3. Once the ShipKeeper tools are there, follow the shipkeeper-setup skill. The server offers it, and it is also in this repository under `skills/shipkeeper-setup/`. Only the everyday tools are in your list. `describe_tools` names the others and says how to run them.

Tell the owner not to make this address reachable from the internet.

### Only to look into a problem

For a boat that is set up already, an agent that only looks things up needs no more than read access. In step 2, ask for `"permissions": "readonly"`, and tell the owner to choose **Read Only**. Then connect as above and follow the shipkeeper-troubleshooting skill, which the server offers too. Steps 3 and 4a don't apply. Ask for **Read/Write** only once the owner wants something recorded.

## 5. Finish

First ask every question that is still open in your notes. Then report what you entered, by system: the problems that are still open, and what is missing because the owner didn't know it or skipped it. Automatic task creation stays off until the owner turns it on in ShipKeeper's **Settings**. Show them where, and suggest they choose **Preview** first.
