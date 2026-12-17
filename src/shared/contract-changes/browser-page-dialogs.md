A task browser's page shows its `alert`, `confirm` and `prompt` dialogs to the captain while the captain holds the browser, instead of answering each one Cancel.
A browser fact gains the optional `dialog`, the page's one dialog waiting on the captain: its number, kind, site, message and a prompt's filled-in answer.
The core request `inf:browser:input` and the browser order `inf:task-browser:input` gain the input `{ kind: "dialog", id, accept, text }`: the captain's OK or Cancel on that dialog, with a prompt's answer.
The browser orders `inf:task-browser:take` and `inf:task-browser:input` gain the optional `dialogs`, whether the captain's window shows a page's dialog.
A home holds a dialog for a paired view only when that view lists the change, so a view without it never meets a page its dialog holds: that dialog is Cancel.
A computer without the change never gets `dialogs`, the home sends it no `dialog` input, and its pages answer every dialog Cancel.
