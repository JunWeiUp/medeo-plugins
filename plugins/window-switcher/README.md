# Window Switcher

See the windows of every app at the side of the screen, and switch to exactly the one you want — not just to its app.

## Four ways in

- **The edge of the screen.** Rest the pointer at the left side of any display and the list slides out, grouped by app. Click a window to bring it forward; move away and the list is gone. It never takes the keyboard from the app you are typing in.
- **Beside the Medeo window.** With tabs in Medeo's main window, a button on the tab bar opens the same panel at the right edge of that window. It stays until you choose a window, press Esc, or click elsewhere; the arrow keys and Return work too.
- **⌥Tab, on Windows Alt+`** (the key above Tab)**.** Hold ⌥ or Alt and press the other key to go through the windows, most recent first; Shift goes back, the arrow keys work too. The list opens on the display the pointer is on. Let go to switch, Esc to stay. A quick tap goes straight back to the window before this one.
- **The launcher.** Type part of a title or an app's name to find a window, or `windows` to see them all.

A number says which display a window is on when it is not this one, counted from the left. Minimized windows and windows of hidden apps are greyed and marked, and come back when you choose them.

It needs Medeo 0.1.91 or later, on macOS or Windows.

## Containers

A container is a fixed place with a number from 1 to 9 that windows go into by themselves. **⌃1** (Alt+1 on Windows) switches to the window in container 1, wherever it is in the list just now.

![Containers in the list at the side](media/en/containers.png)

- **Put a window in:** point at it in the list at the side, click ⋯ (or right-click) and choose a number: for every window of the app, or only those whose title contains a text. Windows like it go there from then on, also after a restart.
- **Switch:** ⌃ and the number, or click the container's name. With several windows in it, pressing again goes through them. With none, it opens the app of the first rule that has no window and goes to the window when it comes; if you have gone elsewhere meanwhile, it leaves you there.
- **Change:** ⋯ after the container's name renames it, gives it another number, removes a rule or the container. The others keep their numbers.
- A window is in one container at most. A rule with a title comes before one for the whole app, and a window you moved by hand stays there until it closes.

Only numbers that have a container are taken. A key that another app already has is crossed out.

## Settings

Which side of the screen, and the edge and the shortcut each on or off. The keys for containers can be ⌃, ⌥ or ⌃⌥ with the number, or off; on Windows they start as Alt, because browsers and editors change tabs with Ctrl and a number. ⌘Tab on macOS and Alt+Tab on Windows stay the way the system has them; Windows gives Alt+Tab to no other program.

## What it does not do

- Containers stay on this computer: they are not synced.
- Opening an app opens just the app, without a file, project or address. An app that is open already, only without a window whose title fits, is not opened again.
- macOS: a window on another Space appears once you have been on that Space since Medeo started: macOS does not tell apps about it earlier.
- When the system does not bring a window forward, the list says so. It never switches to a different one instead.

## Permissions

Window management (to list other apps' windows and bring one forward; macOS asks for Accessibility, Windows for nothing), applications (the list of installed apps, only to open the one of an empty container), global shortcuts, its own window, and storage: the containers you make (name, number, apps, and the title text you typed) and whether the explanation of Accessibility was shown. Only titles and positions are read, never what is inside a window. Apart from the text you typed for a container, no title is saved, and nothing is sent.
