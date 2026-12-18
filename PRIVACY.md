# LeaveCover privacy policy

Last updated: 18 December 2026.

LeaveCover is an Atlassian Forge app built for Codegeist 2026 by an
independent developer. It runs entirely inside Atlassian Forge on
the site where it is installed. There is no external server.

## What the app reads

When a user runs Plan or Execute, the app reads, as that user, the
user's open Jira issues (summary, priority, due date, labels,
components, status, issue links, project, last update), a bounded
sample of recently updated issues in the same projects to suggest a
cover owner (assignee display name, labels, components, status),
and Confluence space information to place the handover page.

## What the app stores

The app stores one receipt per execute run in Forge key-value
storage on the same Atlassian site. A receipt contains the leave
window, issue keys and summaries, risk scores and reasons, cover
subtask keys, suggested cover owner display names, the handover
page title and link, and read-back results. The receipt is keyed to
the user who ran execute, and only that user can read it back
through the app.

The app also creates, as the user, cover subtasks, comments on the
original issues, and a Confluence handover page in a LeaveCover
space. Those are normal Jira and Confluence content on the site.

## What the app does not do

No data leaves the Atlassian site. No analytics, no advertising,
no sale or sharing of data, no model or AI service receives site
data. The app has no public endpoint.

## Retention and deletion

Receipts stay in Forge storage until the app is uninstalled from
the site, which removes its Forge storage. Cover subtasks,
comments and the handover page are site content and can be deleted
by site users with the usual Jira and Confluence permissions. To
ask about data stored by the app, contact the support address
listed on the app distribution page.

## Contact

Support: selenabucok@gmail.com
