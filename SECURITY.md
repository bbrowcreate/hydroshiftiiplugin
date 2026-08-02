# Security Policy

## Supported version

Only the latest version on the default branch is supported.

## Reporting a vulnerability

Do not post secrets, USB captures, screenshots, logs, device serials, or other
private data in a public issue.

Use GitHub's **Report a vulnerability** option on the repository's Security
page if it is available. Otherwise, open a public issue that asks the
maintainer for a private contact method without including sensitive details.

## Data handling

The plugin has no telemetry and does not transmit user data. Its only network
reference is the vendor-hosted product image returned by `ImageUrl()`;
SignalRGB decides whether to retrieve that image.
