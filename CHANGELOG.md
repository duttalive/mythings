# Changelog

Versions are `MAJOR.MINOR.PATCH`: a new major (v1, v2) for big upgrades, minor (1.1.0) for features and bug fixes, patch (1.0.1) for small changes. This file is shown at [/changelog](https://mythings.dynocoder.com/changelog); `pnpm release` adds each new entry (see CLAUDE.md).

## Version 2.13.0 — 2026-12-02

- **Sign in with a code.** Sign-in emails now contain just a 6-digit code: type it into mythings and you're in. There's no link to tap, so the code works wherever you read your email, on your phone or your computer. Continue with Google works as before.
- Sign-in links in older emails no longer work; they take you to the sign-in screen, where you can get a code.

## Version 2.12.0 — 2026-12-01

One way in for everyone.

- **One sign-in screen.** Signing in and signing up now start on the same Welcome to mythings screen: Continue with Google, or enter your email and we'll send you a code. There's nothing to choose between, and no password.
- **Your name, before your account.** If you're new, mythings asks what to call you before your account is created. Coming from Google, your Google name is filled in, ready to keep or change. Changed your mind? Start over, and nothing is created.
- **Clearer sign-in emails.** The code comes first, with one button to sign in or create your account.
- Friendlier messages when a code has expired, a link has already been used, or Google sign-in doesn't go through.

## Version 2.11.1 — 2026-11-30

- The home page now says there's no password to remember: you continue with Google, or with a code we email you.
- Signing in with Google shows the mythings logo.

## Version 2.11.0 — 2026-11-29

Sign in with Google, and goodbye to passwords.

- **Continue with Google.** The sign-in and sign-up pages have a Continue with Google button. The first time, it creates your mythings account from your Google name and email; after that, it signs you straight in. mythings receives only your name, your email address and an ID for your Google account.
- **Already have an account?** If it uses your Gmail address (or an address your work or school manages with Google), Continue with Google signs you in to it. Otherwise, sign in with an emailed code and choose **Connect Google…** in Settings → Account. You can disconnect it there too.
- **Passwords are gone.** Everyone now signs in with an emailed code or with Google; there's nothing to remember or reset.
- **End-to-end encryption is unchanged.** If you turned it on while you had a password, that password is still your encryption passphrase until you change it in Settings → Security.
- The Privacy Policy describes signing in with Google.

## Version 2.10.2 — 2026-11-29

- **The sidebar button has moved into the sidebar.** It now sits at the top right of the sidebar and hides it. While the sidebar is hidden, the same button is at the left of the top bar and brings it back. On a phone, the button at the top right of the drawer closes it.
- The Privacy Policy, Terms of Service and home page footer now name the business that runs mythings.

## Version 2.10.1 — 2026-11-29

- **Reorder your tabs.** On a computer, drag a tab left or right along the tab strip to put it where you want; the other tabs slide out of the way, and Esc puts it back. From the keyboard, ⌥⇧⌘← / ⌥⇧⌘→ (Ctrl+Alt+Shift+← / → on Windows and Linux) moves the tab you're in. Tabs keep their order after a reload.

## Version 2.10.0 — 2026-11-29

No more passwords. You sign in, and sign up, with a code or link we email you.

- **Sign in by email.** Enter your email and choose **Continue with email**. The email has a **Sign in** button and a 6-digit code: open the link, or type the code where you asked for it (handy when your email is on your phone and you're on a computer). The link only signs you in when you press its button.
- **Signing up** takes your name and email, then the code or link; there's no password to choose. Signing in with an email that has no account yet creates one and asks what to call you.
- **Already have a password?** It still works for now under **Sign in with a password**, but it can no longer be changed or reset, and passwords are going away in a coming update. Forgot it? Just sign in with an emailed code.
- **End-to-end encryption has its own passphrase.** Turning encryption on asks you to choose an encryption passphrase, separate from how you sign in; new devices ask for it once. If you turned encryption on before, your passphrase is your password. You can change it with **Change passphrase…** in Settings → Security, and if you forget it, your recovery key opens your tasks and lets you choose a new one.
- **Confirm it's you.** Turning encryption on or off, changing the passphrase or making a new recovery key asks you to confirm with an emailed code if you signed in a while ago.
- The Privacy Policy is updated to describe sign-in codes and the encryption passphrase.

## Version 2.9.4 — 2026-11-27

A polish pass across the whole app. Nothing works differently; it just looks and feels more consistent.

- **Clearer keyboard focus.** Whatever you tab to shows the same blue outline everywhere, including inside menus, where it used to look just like hovering.
- **Icons that are easier to see.** The Today star keeps its yellow and gains a darker edge on light backgrounds. Anytime, Someday and the Logbook have colours tuned for both light and dark, and Upcoming is now blue, so red means only overdue, deadlines and what's due.
- **The same buttons and fields everywhere.** Sign-in, the lock and unlock screens, Settings, Security and the confirmation dialogs now share one look, with greyed-out buttons when there's nothing to do yet. Security's rows match the rest of Settings, and "Turn off…" and "Remove" are outlined in red.
- **Buttons say what they're doing.** Instead of "…", you'll see "Signing in…", "Unlocking…" or "Saving…".
- **Smoother and steadier.** Highlights fade in when you hover, and a task no longer shifts or changes weight when you open it.
- **Empty lists** show their view's icon, faded, above the message.
- **On phones:** more buttons, chips and menu options are easier to tap. Menus opened from the sidebar, the selection bar or Quick Entry now open as a sheet across the whole screen instead of a squeezed one, and messages no longer sit on top of the selection bar.
- **Text size:** checkboxes, icons and the page width now scale with the Text size you pick.
- Long names wrap in Trash and in the "Complete project" dialog, and Quick Find no longer squeezes a title next to a long path.

## Version 2.9.3 — 2026-11-27

- **Filters work top to bottom.** Pick one or more Life Buckets first; the Area and Project dropdowns then list only what's in them, grouped by bucket. Picking an area or project narrows just its own Life Bucket, so other buckets you picked stay whole. Unticking a Life Bucket clears what you picked inside it. Tags still work on their own.
- **The same filters everywhere.** Today and Overdue now show the Tag dropdown with all your tags, like every other view, and every view shows all four dropdowns.
- **Settings on phones:** tapping a section name in the bar at the top now scrolls to that section.

## Version 2.9.2 — 2026-11-27

A cleaner Settings page.

- Settings are grouped into panels, one per section, that read clearly in both light and dark.
- A row of section names under the title stays in view as you scroll: tap one to jump there, and it shows which section you're in.
- On phones, settings with buttons or choices put them under their name, so text like the encryption explanation is no longer squeezed into a narrow column. Switches and choices are bigger to tap, and Full width (which only matters on bigger screens) is no longer shown.
- Buttons you can't use yet, like Save before you change your name, now look greyed out instead of half-lit.
- Signing out of every device is a red "Sign out everywhere…" button, set apart from the rest.
- About shows the version, with What's new, the Privacy Policy and the Terms of Service as rows you can tap.

## Version 2.9.1 — 2026-11-27

- The sync status no longer shows "Synced" while a change is still being saved

## Version 2.9.0 — 2026-11-27

Filter any list, choose your sidebar, and to-dos are now tasks.

- A new filter bar at the top of Today, Upcoming, Anytime, Someday, Overdue, Deadlines, the Logbook, Trash and Task Notes: pick any Life Buckets, Areas, Projects and Tags to narrow the list. Within one dropdown any choice matches (two tags now show items with either tag); across dropdowns everything must match. Clear filters puts the whole list back. It replaces the row of tag chips; a project's, area's or Life Bucket's page offers the Tag dropdown.
- Choose which views show in the sidebar, in Settings → Sidebar. Inbox, Today, Logbook and Trash always show; Deadlines and Task Notes can now be added to the sidebar too. Reset sidebar to default puts it back, and every view can still be opened from search.
- Each view now says, under its title, what it's for.
- To-dos are now called tasks everywhere in the app, emails and guide.
- The Privacy Policy and Terms now say "tasks" too; nothing else in them changed.

## Version 2.8.0 — 2026-11-26

Tabs on desktop, and a simpler Focus Mode.

- Tabs on desktop: keep several pages open at once in a tab strip above the page, like a browser's. Open a new tab with + or ⌥⌘T (Ctrl+Alt+T); ⌘T works too where your browser allows it. ⌘-click or middle-click a list or link, middle-click a to-do or project, or choose Open in New Tab in an open to-do's ⋯ menu to open it in a new tab. Close tabs with × or ⌥⌘W, and switch with ⌥⌘← / ⌥⌘→. Tabs are remembered on this device.
- Focus Mode is now one countdown with a set end time. Pick 15, 25, 45, 60 or 90 minutes, or type your own, then start. Add 5 minutes while it runs. When time's up you'll hear a chime and get a notification, then choose to complete the to-do, add 5 minutes, start again or end focus. Normal and Pomodoro modes have been removed.
- The Privacy Policy mentions that open tabs are kept on your device.

## Version 2.7.0 — 2026-11-26

Focus Mode, and tidier to-dos on phones.

- Focus Mode: open a to-do and press Focus (or ⌥F), or use Focus on its Task Notes page, to put it on the whole screen with a timer, its checklist and its notes. Normal counts up; Pomodoro runs 25-minute focus rounds with short breaks and a longer break after every fourth round (lengths are adjustable). A chime plays when a round or break ends, and with notifications on you're told even if the app is closed. Minimize it to a small timer pill to keep using the app, and finish with "Complete to-do and end focus". The timer stays on the device you start it on.
- On phones, a to-do with tags, a checklist or dates now shows them on a line under its title, so long titles are no longer squeezed into a narrow column.
- The open to-do is now just its title, checklist and buttons. Notes are read and written on the to-do's Task Notes page (the notes icon at the bottom of the open to-do).
- Long tag names on a row are shortened with "…".
- The Privacy Policy now describes Focus Mode alerts.

## Version 2.6.0 — 2026-11-23

Checklists you can rearrange, and checklists in Task Notes.

- Rearrange a to-do's checklist by dragging an item by the handle that appears on its left (always shown on phones and tablets). While typing in an item, ⌘↑ / ⌘↓ moves it up or down.
- A to-do's page in Task Notes now shows its checklist at the top, apart from the notes, with how many items are done. Tick, edit, reorder or add items right there; it's the same checklist as in the open to-do.

## Version 2.5.0 — 2026-11-23

Today now means today.

- Today shows only what you've planned for today. Anything planned for an earlier day that didn't get done moves to Overdue instead of piling up in Today, marked "Planned" with its day.
- A deadline no longer puts a to-do in Today by itself: plan it for today to see it there. It still shows its red flag everywhere else.
- Overdue to-dos stay in Overdue until you complete them or change the deadline; Today isn't offered for them, and Alt+T or dragging one onto Today explains why.
- Dates that have already passed can't be typed into When or Quick Entry; you'll see "That date has passed".
- This Evening has been removed. To-dos you had set for the evening are simply in Today, and typing "tonight" means today.
- New List now asks which Life Bucket a new project or area goes in. The one you're in comes first and is already picked, and you can start a new Life Bucket right there. With only one Life Bucket, it doesn't ask.
- Clicking the Task Notes button again closes Task Notes and takes you back to where you were.

## Version 2.4.2 — 2026-11-23

Fixes for Task Notes and titles, especially on phones.

- Long titles now wrap onto more lines on a to-do's Task Notes page and on project, area, Life Bucket and tag pages, instead of being cut off.
- The hint on an empty line in Task Notes is shorter ("Type / for blocks") and no longer overlaps the text or list below it, and list numbers stay lined up.
- An empty item at the end of a numbered or bulleted list is no longer saved as stray text (like "2.") in the item above it. Notes affected by this open correctly again.
- Tapping into Task Notes on an iPhone no longer zooms the page.
- The arrow on a toggle is easier to tap, and the / menu stays on screen near the right edge.
- The installed app on Android no longer shows a blue bar at the bottom of the screen.

## Version 2.4.1 — 2026-11-23

Task Notes, a full-width layout, and a tidier sidebar.

- Scratch Pad is now called Task Notes. Everything works the same; open it from the notes icon at the top of the page, Quick Find, or g then n. Old Scratch Pad links still work.
- Full width: the new button at the top of every list (and Settings → Appearance → Full width) lets lists and Task Notes use the whole window instead of a centered column. It's off to start with and is saved with your account.
- The Tags heading in the sidebar now has an arrow, like a Life Bucket, to hide or show all your tags at once. It's saved with your account, and visiting or adding a tag shows them again.
- The home page now covers Life Buckets, Task Notes and end-to-end encryption.
- The Privacy Policy and Terms mention Task Notes and that your settings include layout choices.

## Version 2.4.0 — 2026-11-23

A Scratch Pad for every to-do, and easier ways to organize.

- Scratch Pad: a to-do's notes are now a place to write as much as you need. Type / for headings, bulleted and numbered lists, checkboxes, toggles, callouts, quotes, code, tables and dividers, or use Markdown shortcuts like # and - as you type. Your existing notes open just as they were.
- Open any to-do in the Scratch Pad (the notes icon at the bottom of an open to-do) to write on a full page.
- The new Scratch Pad tab, from the icon at the top of every page, Quick Find or g then p, lists every to-do with notes and searches all of them. Quick Find also shows where your search words appear in notes.
- Move a to-do from the open to-do: click the list it's in (or the Move icon) and pick another. The list picker now groups areas and projects by Life Bucket and includes project headings.
- A Life Bucket's page has New Area and New Project buttons, so you can add one right where it belongs.
- If you close or reload the page right after typing, what you typed is still saved.

## Version 2.3.0 — 2026-11-20

Choose how long to-do titles look.

- Checklist items now wrap onto more lines as you type, like to-do titles, so you can read every step in full.
- New setting in Settings → Appearance: **Long to-do titles**. Keep **Wrap** (the default) to see whole titles in your lists, or pick **One line** to keep each title on a single line ending in "…". An open to-do always shows its whole title and checklist. The choice is saved with your account, so it's the same on all your devices.

## Version 2.2.0 — 2026-11-20

A clearer way to organize your lists: Life Buckets.

- Life Buckets: group the big parts of your life, like Work, Family or Personal. Each Life Bucket holds its areas and projects side by side. Create one from New List; its page shows its areas and projects.
- Areas are now for to-dos that keep going, like Health or Home upkeep. They hold to-dos only and have no deadline.
- Projects are for work with an outcome, from start to finish, and can have a deadline. Every area and project sits in a Life Bucket.
- Your lists were rearranged for you, and nothing was lost: an area that held projects is now a Life Bucket with the same name, and if it had its own to-dos, they're in an area of that name inside it. Other areas and projects are in a "Personal" Life Bucket. Rename, move or delete any of them.
- In the sidebar, each Life Bucket shows its areas, then its projects. Drag to reorder them or move them between Life Buckets, and use the arrow to hide what's inside.
- Long to-do titles now wrap onto more lines instead of being cut off, in lists and when a to-do is open.
- The Privacy Policy now mentions Life Buckets among what you store.

## Version 2.1.0 — 2026-11-19

A new Overdue list, and tags you can arrange right in the sidebar.

- Overdue: to-dos and projects whose deadline has passed now leave Today and wait in a new **Overdue** list in the sidebar, after Someday, with a red count. It's grouped by the day each was due, most overdue first, and says how late each group is. Want to work on one today anyway? Set its When to Today and it shows in both.
- Today now shows what's due today; its red count is for those, and for overdue items you've scheduled for today.
- Open Overdue with **g o**, or type "Overdue" in Quick Find.
- Tags: drag a tag in the sidebar onto another to nest it inside, or onto its top or bottom edge to change the order. On a phone, press and hold to drag.
- Delete a tag from the sidebar: right-click it and choose Delete Tag…, or drag it onto Trash. Right-click a nested tag to move it out of its parent.
- Deleting a tag now tells you how many tags nested inside it go too.

## Version 2.0.0 — 2026-11-19

Your to-dos can now be end-to-end encrypted, so only you can read them.

- End-to-end encryption: turn it on in Settings → Security. Your to-dos, notes, checklists and the names of your projects, areas, headings and tags are encrypted on your own devices before they're saved or synced, so nobody else can read them, including us. Everything already in your account is encrypted when you turn it on, and you can turn it off again.
- Recovery key: when you turn encryption on, you save a recovery key. If you ever reset your password, it unlocks your to-dos again. Make a new one any time in Settings → Security.
- Your other devices ask for your password once to read your encrypted to-dos. Signing in on a new device unlocks them straight away.
- Passcode: once encryption is on, lock mythings on any device with its own passcode. It locks itself when you're away (right away, or after 1, 5 or 15 minutes) and whenever the app is reopened, and you can lock it yourself with Lock now. Forgot it? Use your password instead.
- Your password no longer leaves your device when you sign in. You may notice signing in takes a moment longer.
- With encryption on, reminders still show what's due on devices that can read it, export gives you a readable file, and import, search, repeats and offline use work as before.
- A password reset link now tells you straight away if it has expired.
- New user guide covering every feature and flow, kept up to date with each release.
- The Privacy Policy and Terms describe encryption and what it means for your data.

## Version 1.9.0 — 2026-11-19

- Deadlines: see every open to-do and project with a deadline in one list, overdue first, then by day. Type "Deadlines" in Quick Find to open it, and use its search box to narrow it by title, notes, project, area or tag.
- Today's tag bar now only offers tags that something in Today has, so picking one never leaves an empty list.
- With "Group to-dos in Today by project" on, moving a to-do (by dragging or with ⌘↑ / ⌘↓) now keeps it within its project's group, instead of seeming to do nothing while quietly changing the order.
- Today now moves on to the new day as soon as you come back to the app, even if your computer was asleep at midnight.

## Version 1.8.0 — 2026-10-27

- Nested tags now show in the sidebar under their parent tag. Hide or show them with the arrow next to the parent: a hidden tag shows how many tags it holds, stays that way on all your devices, and opens again when you go to one of its tags.
- A tag's page now shows everything with that tag: open items (including those tagged with any tag nested inside it), its repeating to-dos and projects, and "Show N logged items" for what's already done.

## Version 1.7.0 — 2026-10-27

- Completed to-dos stay within reach: at the end of a project or area, "Show N logged items" lists what's been done there, newest first with the day it was done. Untick one to bring it back.
- On phones, swiping a to-do no longer also starts dragging it, so the delete confirmation responds to your first tap.

## Version 1.6.0 — 2026-10-27

Safer deleting, and more control over projects and tags.

- Deleting anything now asks first, and says what goes with it (for example a project's to-dos). Cancel is the default, so a stray tap or Enter keeps everything. Things you delete still go to Trash, and Undo still works.
- Emptying Trash asks you to tick "I understand this can't be undone" first.
- Reorder headings in a project by dragging them by their title, or with Move Up / Move Down in a heading's menu. Their to-dos move with them.
- Add tags straight from the sidebar with the + next to Tags. Press Enter to add one and keep typing the next.

## Version 1.5.1 — 2026-10-26

- In dark mode, it's now easy to see which option is selected in Settings (theme, text size, when completed to-dos move to the Logbook) and in a repeat's "On a schedule / After completion" choice.

## Version 1.5.0 — 2026-10-26

- Hide or show an area's projects in the sidebar with the arrow next to the area. A hidden area shows how many projects it holds, stays that way on all your devices, and opens again when you go to one of its projects.

## Version 1.4.0 — 2026-10-26

Easier sign-up, your name, and clear policies.

- Sign up with your name and email: we send you a link, and you choose your password on the page it opens. No more codes to type.
- Add or change your name in Settings → Account.
- New Privacy Policy and Terms of Service pages, linked from sign-up, the home page and Settings → About. They work offline too.
- Clearer messages when you need to wait before trying again.
- You'll be asked to sign in again after a long time, even on a device you use every day.

## Version 1.3.0 — 2026-10-25

Open to everyone, with a proper front door.

- Anyone can create a free account again.
- A new home page at mythings.dynocoder.com shows what mythings does, with a small Today list you can try.
- Sign-up and sign-in have their own addresses (/signup and /login), and the logo takes you back home.

## Version 1.2.1 — 2026-10-25

- Tighter limits on password guessing and reset emails

## Version 1.2.0 — 2026-10-25

Security and privacy improvements.

- Stronger protection for accounts, sign-up and password resets.
- Signing out also stops this device's reminders for your account.
- New accounts are by invitation for now.

## Version 1.1.1 — 2026-10-25

- Show or hide your password while typing it, with the eye button in the password field (sign in, sign up, reset and change password).

## Version 1.1.0 — 2026-10-25

Works properly on phones, and a few things you asked for.

- Made for phones: bigger tap targets, pickers that open as bottom sheets, a search button, no zooming when you tap a field, and room for notches and home bars in the installed app.
- New accounts confirm their email first: sign-up sends a 6-digit code, and the account is created once it's entered.
- Text size setting (Settings → Appearance), separately for each device.
- On a computer, drag the sidebar's edge to make it wider or narrower (double-click to reset).
- Signing out now asks first, so a stray tap won't sign you out.

## Version 1.0.1 — 2026-10-25

A new look and clearer version numbers.

- The app now uses the Lexend typeface, designed for easy reading.
- Version numbers now follow MAJOR.MINOR.PATCH: majors (v1, v2) for big upgrades, minors (1.1.0) for features and fixes, patches (1.0.1) for small changes.

## Version 1.0.0 — 2026-10-25

The first public release. mythings is free for anyone.

- Inbox, Today (with This Evening), Upcoming, Anytime, Someday, Logbook and Trash.
- Areas, projects with progress rings, headings, checklists, notes and nested tags.
- Schedule with natural language ("next fri", "in 2 weeks"), deadlines, reminders and repeating to-dos.
- Quick Entry (⌥Space) with inline #tags, @dates, !deadlines and /lists, and Quick Find by just typing.
- Drag and drop, multi-select, undo and redo, and a full set of keyboard shortcuts (press ?).
- Syncs instantly across all your devices and works fully offline; changes made offline sync when you're back.
- Install it as an app on your phone or computer; updates arrive automatically.
- Reminders as notifications, light and dark themes, swipe gestures on phones, export and import.
- Accounts with email and password, including password reset by email.
