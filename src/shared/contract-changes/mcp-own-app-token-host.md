`IntegrationsView.signingIn` may name `tokenHost`: the host the person's own app's code and secret go to, when the server's sign-in documents put it on another host than the sign-in page.
A newer home leaves `tokenHost` out of `signingIn` in replies and pushes for a view that does not list this change, which reads `signingIn` strictly.
An older home refuses an app of the person's own at such a sign-in before the browser opens, so its view names no such host.
