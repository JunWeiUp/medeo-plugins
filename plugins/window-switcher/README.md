# Window Switcher

See the windows of every app at the side of the screen, and switch to exactly the one you want — not just to its app.

## Three ways in

- **The edge of the screen.** Rest the pointer at the left side of any display and the list slides out, grouped by app. Click a window to bring it forward; move away and the list is gone. It never takes the keyboard from the app you are typing in.
- **⌥Tab, on Windows Alt+`** (the key above Tab)**.** Hold ⌥ or Alt and press the other key to go through the windows, most recent first; Shift goes back, the arrow keys work too. The list opens on the display the pointer is on. Let go to switch, Esc to stay. A quick tap goes straight back to the window before this one.
- **The launcher.** Type part of a title or an app's name to find a window, or `windows` to see them all.

A number says which display a window is on when it is not this one, counted from the left. Minimized windows and windows of hidden apps are greyed and marked, and come back when you choose them.

On Windows it needs Medeo 0.1.91 or later.

## Settings

Which side of the screen, and the edge and the shortcut each on or off. ⌘Tab on macOS and Alt+Tab on Windows stay the way the system has them; Windows gives Alt+Tab to no other program.

## What it does not do

- macOS: a window on another Space appears once you have been on that Space since Medeo started: macOS does not tell apps about it earlier.
- When the system does not bring a window forward, the list says so. It never switches to a different one instead.

## Permissions

Window management (to list other apps' windows and bring one forward; macOS asks for Accessibility, Windows for nothing), global shortcuts, its own window, and storage for one flag: that the explanation of Accessibility was shown. Only titles and positions are read, never what is inside a window. Nothing about your windows is saved or sent.
