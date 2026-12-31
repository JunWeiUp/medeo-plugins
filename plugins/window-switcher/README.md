# Window Management

See the windows of every app at the side of the screen, and switch to exactly the one you want — not just to its app.

## Three ways in

- **The edge of the screen.** Rest the pointer at the left side of any display and the list slides out, grouped by app. Click a window to bring it forward; move away and the list is gone. It never takes the keyboard from the app you are typing in.
- **⌥Tab, on Windows Alt+`** (the key above Tab)**.** Hold ⌥ or Alt and press the other key to go through the windows, most recent first; Shift goes back, the arrow keys work too. The list opens on the display the pointer is on. Let go to switch, Esc to stay. A quick tap goes straight back to the window before this one.
- **The launcher.** Type part of a title or an app's name to find a window, or `windows` to see them all.

## Find a window by typing

Click the field at the top of the list at the side and type; the list then stays until you choose a window, press Esc, or click elsewhere. The list of ⌥Tab has the same field: type a letter while you hold ⌥, or click the field; from then on the list stays when you let go of ⌥, and Return switches. In the list of Show All Windows you can type right away. The initials of an app come first: `vsc` is VS Code. The name an app has on the other system or in another language works too: 微信 and WeChat find the same one. The next time you type the same letters, the window you chose comes first, also after a restart.

![Finding a window by typing](media/en/find.png)

A number says which display a window is on when it is not this one, counted from the left. Minimized windows and windows of hidden apps are greyed and marked, and come back when you choose them.

It needs Medeo 0.1.91 or later, on macOS or Windows.

## Containers

A container is a fixed place with a number from 1 to 9 that windows go into by themselves. **⌃1** (Alt+1 on Windows) switches to the window in container 1, wherever it is in the list just now.

![Containers in the list at the side](media/en/containers.png)

- **Put a window in:** point at it in the list at the side, click ⋯ (or right-click) and choose a number: for every window of the app, or only those whose title contains a text. Windows like it go there from then on, also after a restart.
- **Switch:** ⌃ and the number, or click the container's name. With several windows in it, pressing again goes through them. With none, it opens the app of the first rule that has no window and goes to the window when it comes; if you have gone elsewhere meanwhile, it leaves you there.
- **One line or more:** a container with one window is one line, with its number and key; with several, its name stands above them.
- **Change:** ⋯ after the container's name (with one window: ⋯, then Edit Container…) renames it, gives it another number, removes a rule or the container. The others keep their numbers.
- A window is in one container at most. A rule with a title comes before one for the whole app, and a window you moved by hand stays there until it closes.

Only numbers that have a container are taken. A key that is taken already is crossed out: on Windows whichever program has it, on macOS only when Medeo itself or another plugin does.

**Another app reacts to the same keys?** macOS does not say that another app uses them, so both do what they do: ⌃2 goes to container 2 and also takes a screenshot, for example. Set Keys for containers to ⌃⌥ with the number in the plugin's settings. The same goes for the shortcut of a workspace: give it another one.

### One app, two systems

微信 put into a container on a Mac is known as WeChat on Windows. The plugin knows about 50 common apps. Add your own under ⋯ on a window, Other names…, with the name the app has on the other system.

## Workspaces

A workspace is a group of containers that come to the front together. Without one, everything stays as it was.

- **Save:** run Save Windows as a Workspace in the launcher. Each app on screen gets a container; those that have one keep it. You see which containers it will hold before anything is saved.
- **Switch:** click its name at the top of the list at the side, or press the shortcut you gave it. Its windows go to their places, and the others are hidden. A hidden window is still in the list, and a click brings it back; when Medeo ends, all of them come back. Windows you open later are not hidden. A window you minimized stays so.
- **Change:** ⋯ on its name renames it, sets a shortcut, chooses its containers, changes the order or removes it. Its containers stay.

![Workspaces in the list at the side](media/en/workspaces.png)

With a workspace the list has two more places: Unassigned, for windows in no container, and Stash, for windows you put off for later. A container can also be limited to a number of windows: those used last stay, the others go to Stash or stack behind.

### Places

⋯ on a container, then Place on the display…: a half, a third, a quarter or all of a display, an area you draw, or simply where its window is now. It is kept as a part of the display, so another resolution changes nothing. Saving a workspace keeps where its windows are.

![Choosing the place of a container](media/en/place.png)

- **Every set of displays has its own places.** Plug one in or out, and the windows go where they belong with these. A set you have not arranged yet gets a suggestion; change it once and it is kept. Locking and unlocking moves nothing.
- **After a restart** of an app or of Medeo, windows go back to their containers and places, also those you put somewhere by hand. One that cannot be told from another is not moved: it is listed in no container until you put it somewhere once.
- **Changed your mind?** At the top of the list: Undo takes back the last move as a whole, Show all, As before (every window back to where it was before anything was arranged, also after a restart), and Pause. Show all and As before leave the workspace: apps you open again and displays you plug in put nothing in place after that, until you go to a workspace again.
- **An app you want to keep for yourself:** tick Never move or hide under ⋯ on its window.

### Open with files and addresses

⋯ on a container, then Files and addresses to open…, attaches up to 8 files, folders and addresses. When the container has no window, its number opens them with the first of its apps that is installed, waits for the window, puts it in place and goes to it. ⋯ on a workspace has Open what is not open: all of it at once, in place, with a single change of the keyboard at the end.

- Only you choose a file, in the system's dialog; the plugin never learns its path. Programs and scripts cannot be attached. Addresses are https, http, obsidian, vscode and slack.
- Not installed, not opened, busy, a file that is gone, one that is refused, no window, or a window with another title: it says which. When an app asks you to sign in first it waits longer, a minute at most.

Windows move by themselves at four moments only: a workspace is shown, an app was opened again, the displays changed, Medeo was started. Full screens are left alone.

Hiding, arranging and attaching files need a Medeo that can do it. On an earlier one a workspace only comes to the front, and these choices are not there.

## The same on every device

On by itself once you are signed in to Medeo: every device signed in to the same account uses one set, and the same number leads to the same container on each. To see how it stands or to turn it off: ⋯ on a container, then Sync across devices…, or Same Containers on Every Device in the launcher.

![The same on every device](media/en/sync.png)

- **Goes along:** containers (number, name, apps, the title text you typed, how many windows they hold, addresses), workspaces (name, containers, order, shortcut; macOS and Windows each have their own shortcut), and names of apps you added.
- **Stays on this computer:** window titles, attached files, places on the display, and what you typed to find a window.
- **Changed on two devices at once:** different things are both kept; of the same thing the later change counts. Without a connection everything works as usual and is sent later.
- **The same number twice:** the container that was made first keeps it, the other gets a free one, and it says so once. If both devices made a container with the same number for the same app, they become one. When all 9 numbers are taken, containers of other devices are not added here and not removed there; the window says how many.
- **Removing:** what you remove on one device is removed on the others. Before most of what is in your account goes at once (3 or more), Medeo asks you, and keeps it until then.
- A change from another device changes containers and workspaces and moves none of your windows. When the workspace that is shown is removed elsewhere, the windows it hid come back.
- A container or workspace can be about 4 KB. One with many long addresses may be more; it stays on this computer only, and the window says so.
- Turn it off and this computer stops. What both sides have stays. What you remove here while it is off comes back when you turn it on again.
- **Another account:** when somebody signs in to Medeo with another account on this computer, it turns off, also after you come back. Turn it on again; only then Medeo asks first, because what is on this computer by then is added to your account.

## Settings

Which side of the screen, and the edge and the shortcut each on or off. When a workspace is shown, the other windows can be hidden, minimized or left alone. The keys for containers can be ⌃, ⌥ or ⌃⌥ with the number, or off; on Windows they start as Alt, because browsers and editors change tabs with Ctrl and a number. ⌘Tab on macOS and Alt+Tab on Windows stay the way the system has them; Windows gives Alt+Tab to no other program.

## What it does not do

- Places, attached files and what you typed to find a window do not go to other devices.
- Switching to a workspace by itself opens no app, and has nothing to do with Spaces or virtual desktops.
- macOS cannot hide a single window of an app: it goes to a corner of the display, where 1 pixel of it stays in view, or is minimized where the corner borders on another display.
- On Windows a hidden window is minimized: its button stays on the taskbar and brings it back as well. Windows that run as administrator are neither moved nor hidden. Consoles, terminals and script programs cannot be opened with files or addresses.
- Some apps do not become as small as an area. Their windows stay in view.
- With nothing attached, opening an app opens just the app, and one that is open already, only without a window whose title fits, is not opened again.
- An app may open a file or address in a window it has. There are no command line arguments, and no choice of a Chrome profile.
- Attached files are for this computer only.
- macOS: a window on another Space appears once you have been on that Space since Medeo started: macOS does not tell apps about it earlier.
- When the system does not bring a window forward, the list says so. It never switches to a different one instead.

## Permissions

Window management (to list other apps' windows, bring one forward, and move and hide them for a workspace; macOS asks for Accessibility, on newer versions called Device Control and Data Access, Windows for nothing), applications (the list of installed apps, only to open the one of a container and what you attached to it), global shortcuts, its own window, and storage: the containers you make (name, number, apps, and the title text you typed), workspaces, names of apps you added, the addresses and names of files attached to containers (never a path), what you typed to find a window and which one you chose, and whether the explanation of Accessibility was shown. Only titles and positions are read, never what is inside a window. Apart from the text you typed for a container, no title is saved as it reads. To remember what you chose, and to know a window again after a restart, this computer keeps a print of its title (a salted hash that does not show it), the print Medeo gives for its document, its position and its container: for 300 windows at most, and 30 days after they were last seen. Without a workspace nothing is kept of windows. Once you are signed in to Medeo, what is listed under The same on every device as going along is kept in your Medeo account, until you turn that off; nothing else is sent.
