Open your tdw from a phone or another computer. After you pair, this tdw answers at `https://<handle>.getbb.app` for anyone signed in to your getbb.app account.

## What you get

- Remote access to the full ThinkDeepWide app through a tunnel. Your tdw makes an outbound connection, so you do not open ports or change your router.
- Port shares. Publish a local HTTP server, such as a dev server, at a share URL. The link opens from any device with your session.
- Pairing for the bb mobile app with a QR code or a one-time code.
- A Remote access section in Settings, and a sidebar shortcut to it, with the connection state and the remote URL.

## How it works

Get a pairing code from the getbb.app dashboard and enter it in Settings. You can also run `tdw connect --code <code> --server <url>`. The plugin keeps the tunnel open in the background and reconnects after a drop. Disable the plugin to cut all remote access at once. `tdw connect off` also disconnects and forgets the pairing.

## For agents

When you view tdw remotely, agents are told to share servers with `tdw connect expose <port>`. A localhost link would not open. The `share-server-links` skill explains the flow. Other commands: `tdw connect status`, `tdw connect unexpose <port>`, `tdw connect shares`, `tdw connect servers`, and `tdw connect machine-code`.

## Requirements

A getbb.app account. Share links open only for viewers with your getbb.app session; they are not public. Mobile pairing needs the "Mobile app" experiment.
