# Security

This app guards private repository data behind Cloudflare Access, so problems
with that are taken seriously.

## Reporting a vulnerability

Please report it privately through GitHub: open the repository's **Security**
tab and choose **Report a vulnerability**. Don't put the details in a public
issue.

If that button isn't there, open an issue that only asks for a private way to
send a security report, without any details, and you'll get one.

Useful things to include: what an attacker could see or change, and the steps or
request that shows it.

## In scope

- Private repos, or groups that only contain private repos, showing up on the
  public page (`/` or `/api/public/state`)
- Reaching `/api/admin` without a valid Cloudflare Access token
- Forged webhook deliveries to `/webhook` being accepted

Problems that need a misconfigured deployment, such as Access not set up on a
deployed copy, are worth reporting if the documentation led to them.
