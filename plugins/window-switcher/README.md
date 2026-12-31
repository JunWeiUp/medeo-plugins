# Window Management

A sidebar at the left edge of the screen lists every open window. Click one, press ⌘Tab, or type two or three letters, and you are in exactly the window you want, not just in its app.

Needs a Medeo later than 0.1.91, on macOS or Windows.

## Turning it on

It is off until you want it. Choose “Window Management…” in Medeo's menu: it says what it reads, what it does not, and what changes. Before you click “Turn On” it reads nothing and takes no key.

![What it says before it is on](media/en/intro.png)

macOS asks for one permission, Accessibility, under System Settings › Privacy & Security. It goes on by itself once that is given, without a restart. Windows needs none.

The sidebar then slides out once by itself for five seconds. After that, move the pointer to the left edge of a screen to bring it out, and away to let it go.

## Getting to a window

| How | macOS | Windows |
|---|---|---|
| Sidebar: touch the left edge, click a row | pointer | pointer |
| Switcher: hold the first key, tap the second, let go | ⌘Tab | Alt+Tab |
| Only the windows of the current app | ⌘\` | Alt+\` |
| Search: a few letters, then Return | ⌃Space | Ctrl+Shift+Space |
| Search while a key is held: type, let go | Fn | right Alt |
| Numbers: hold it, type one or two digits, let go | ⌥ | Alt |
| Switch workspaces | ⌃⌥1–9 | Ctrl+Win+1–9 |

Every one of these can be changed in the settings, and all of them use the same list of windows.

### The sidebar

![The sidebar](media/en/sidebar.png)

One row per window. What is unusual about one is said in words at its end: minimized, hidden, not responding, out of reach. Unread counts come from the icon in the Dock on macOS, and from a title that begins with “(3)” on Windows. The sidebar lies over your windows and never takes the keyboard from the app you type in.

- **Using a window never changes the order.** A new one comes last in its group. Drag a row, or the title of a group, to change it; that lasts across restarts.
- **Grouping and range**, at the top right: by app, by purpose or without groups; everything, only this display, or only the current desktop. Each display has a sidebar with settings of its own. When only some windows are listed, the bottom says how many are not.
- **Pin** it to keep it. Two fingers to the left put it away for now, and the left edge brings it back.
- **Right-click a row** to close, minimize, hide or quit, to put it into the stash, or to leave its app out of the sidebar. “Close” is also there when the pointer rests on a row. An app that asks whether to save is brought to the front.

### The switcher

![The switcher](media/en/switcher.png)

- A quick tap goes straight back to the window before, without a list.
- Type while you hold it to search. The list then stays when you let go, and Return switches.
- Hold W, Q, M or H for half a second to close, quit, minimize or hide what is chosen. A tap is a letter.
- Apps without a window come last. Choosing one is a click on its icon in the Dock.

### The search

![The search](media/en/search.png)

- First letters of the app and the title come first, Chinese by the first letters of its pinyin. The start of a word, letters in the middle and one wrong letter are found as well.
- An app is known by its other names too: 微信 and WeChat are the same.
- The same windows and the same letters always give the same order. How recently a window was used does not count.
- **Teach it once**: choose a result that is not the first, and the next time the same letters lead there, whatever its title is by then and also after a restart. Only up to three letters are remembered, and each can be deleted in the settings.
- The panel is on the display your pointer is on. Your Latin keyboard is chosen while it is open, and your own again afterwards.
- Where ⌃Space changes the input source, the search uses ⌃⇧Space instead, and says so once.

### Numbers

![Numbers while ⌥ is held](media/en/numbers.png)

Hold ⌥ and every row shows its number: 1 to 9 and 0 for the first group, tens, twenties and so on for the next ones. Type it, then let go. Typed fast enough the sidebar does not even slide out. The sidebar comes out on the display your pointer is on; where two displays are grouped differently, the numbers are those of that one.

## Workspaces

A workspace is a set of windows in a few groups by what they are for, such as “Ask AI”, “Writing” and “Research”. Save it once, and one click opens all of it and puts everything in its place.

### Save what is on screen

![Save as Workspace](media/en/save.png)

Arrange your windows and click “Save as Workspace” at the bottom of the sidebar. The groups come from where the windows are, and have names already: type to change one, and press Return. Windows that were only open for a moment are left out.

From then on the sidebar is grouped by purpose.

- **Another group**: drag a row, or the window itself, onto a group of the sidebar. It belongs there from then on, also after it was closed and opened again. The line that says so can undo it. What belongs nowhere is under “Unassigned”.
- **What is not open** stays as a grey row. Click it to open it. For an app that is not installed there is a link to download it.

### Launch and switch

![How far a launch is](media/en/launch.png)

Click a workspace, or press ⌃⌥ and a digit. Apps that are not open are opened one after another, and each window goes to its place when it comes. The panel at the bottom right says how far it is, and can stop it. It never takes your keyboard: click a window that is there already, and you stay in it.

- Once everything has a result, only what did not work out is listed, with one thing to do about each: “This Is It”, wait, try again, download, or skip.
- A window that cannot be told from another one is not moved. You are asked once, and it is known afterwards.
- When you switch, these windows take their places and the others are put away. Those are still in the sidebar, and a click goes to where they belong. A window you minimized yourself stays minimized.
- The name at the top of the sidebar also has “Arrange Again”, “Show All Windows”, and the way back to where everything was before.

### Where the groups are

![The layout](media/en/layout.png)

Before the first launch on a computer you see where each group will be. Drag the line between two, or start from where your windows are now; “Adjust Layout…” brings it back later. Every set of displays has a layout of its own, and it only counts on this computer. Layouts of your other computers can be looked at, and be a start for this one.

**Auto-reposition**: windows are only moved after you launch a workspace, reopen an app, restart the computer, or connect a display. It says how many were moved, can undo all of it, and can be turned off. A full-screen window is not moved.

### Edit

![Editing a workspace](media/en/workspace.png)

Click the name at the top of the sidebar and choose “Edit…”. Everything counts at once; there is no button to save.

- A workspace: its name, icon, shortcut and order, and whether launching it opens what is not open.
- A group: which apps it takes, or only windows with certain words in the title. Browsers and terminals can go in as a kind. How important it is, how many windows it holds, and which folders, files and addresses are opened with it.
- A deleted workspace can be restored for 30 days. Deleting the one in use brings back every window that was put away for it.

### The stash

For a window you want out of the way: right-click it and choose “Stash”, or drag it to the bottom of the sidebar. It is out of sight at once, and in the stash whatever workspace you switch to. One click brings it back.

### No window is ever lost

When Medeo quits, when this is turned off, or when something breaks, every hidden window comes back.

## Settings

Choose “Window Management…” in Medeo's menu, or run it from the launcher.

![Settings](media/en/settings.png)

- **Workspaces**: see “Edit” above. Recently deleted ones are here as well.
- **General**: take over ⌘Tab, auto-reposition, slide out over full-screen apps, swipe down from the top edge of the trackpad, syncing, and turning it all off.
- **Shortcuts**: change any of them; it says who uses one already. Add switchers of your own for one workspace, or one of its groups.
- **Apps**: three switches each: show in the sidebar, may move its windows, and pause shortcuts while it is in front, for virtual machines and remote desktops.
- **Hidden windows**: show an app again, or hide only windows with certain words in the title. You see which ones before you save.
- **Learned letters**: delete them one by one.

Turn off “Take over ⌘Tab” and ⌘Tab and ⌘\` are the system's again at once. Switching windows is then on ⌥Tab and ⌥\` (Alt+\` and Ctrl+Alt+\` on Windows).

## When the keys go back to the system

When Medeo stops, quits or breaks, ⌘Tab is the system's at once. In these cases it is only for a while; the top of the sidebar says why, and the sidebar still works:

- A password is being typed, and macOS lets no other program see the keyboard. It says which program that is.
- An app you chose to pause the shortcuts for is in front.
- On Windows, a window that runs as administrator is in front.
- Accessibility was turned off: the sidebar only has a button to restore it, and goes on by itself after that.

## Coming from Contexts

Both use the same keys by default. If Contexts is running when you turn this on, you are asked who gets them: quit Contexts and use these, or leave the shortcuts off and only use the sidebar. In the second case you are asked once more when Contexts has quit.

## Upgrading from 0.3.0

- The sidebar is the new one. ⌘Tab does not change yet and ⌥Tab still works, until you click “Turn On” in the introduction.
- Containers 1–9 become groups of the workspaces that used them, one copy for each. Those no workspace used become “Workspace 1”. Numbers become an order, and ⌃ with a digit is not used any more.
- Windows you placed by hand, positions, attached files and addresses, and learned letters come along. The old data stays as it was.
- While only some of your devices are upgraded, all of them work, but changes do not reach the others until they are upgraded as well.

## The same on every device

It is on once you are signed in to Medeo, and can be turned off under General in the settings.

- **Synced**: workspaces and their groups (names, rules, order, shortcuts), the three switches of each app, windows that are not shown, app names you added, learned letters, and the name of this computer with its layouts, which other devices can see but not change.
- **Only on this computer**: window titles, projects recognized from them, attached files, shortcuts, and how the sidebar is grouped, pinned and ordered.
- Words you write yourself are synced, such as those of a title to hide. It says so where you write them.
- Changes to different things on two devices are both kept; for the same thing the later one counts. It works offline too.
- What another device changes never moves your windows right away. It counts from the next launch on, or when windows go back to their places.
- When you delete most of what the account has at once, Medeo asks first and keeps it there until you confirm.
- When another account signs in on this computer, syncing is turned off until you turn it on again.

**On another computer** you are told how many workspaces came along when you sign in, and no window is touched before you click “Turn On Here”. Apps are the same ones as far as this system has them; for browsers and terminals the one you use here is taken; for others you choose once.

## Limits

- Projects recognized from titles stay on this computer, so on another one a window has to be dragged once more.
- macOS cannot hide a single window of an app. It is moved to a corner of the screen, where one pixel of it stays visible. On Windows hidden means minimized.
- On macOS a window on another desktop is sometimes only listed after you have been there.
- An app without Accessibility support has one row: you can go to it, but it cannot be moved. Windows that run as administrator are listed on Windows, but cannot be changed.
- Letters typed while Fn is held go to the search, so Fn+A, C, D and N of the system do not arrive. Choose another key if you need those. Many external keyboards keep Fn to themselves, and some input methods take it first, such as those you speak to while it is held. The settings say who does; the right ⌥ works there.
- macOS cannot tell the left ⌃ apart, so only the right one can show the numbers, and does not say when Caps Lock is let go, so it cannot be held to type.
- Some apps refuse to get as small as their place. Such a window stays on the screen.

## Permissions and privacy

- **Window management**: lists, switches, moves, closes and hides windows, and takes over the shortcuts you chose. It reads the title, size and position of windows and nothing inside them, and asks for neither screen recording nor input monitoring. Only your shortcuts are taken; every other key passes through and is neither recorded nor stored.
- **Applications**: reads which apps run and are installed, for their icons and to open them.
- **System info**: the system and the name of this computer, to tell your devices apart.
- **Storage**: the settings and workspaces above. To know a window again after it was reopened, titles are kept on this computer: at most 400, and those not seen for 90 days are deleted. They are never uploaded.
- **Windows of its own**: the sidebar, the panel, the line at the bottom, and the settings.
