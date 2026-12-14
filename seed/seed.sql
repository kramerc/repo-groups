-- Fake data for local development only. Run with `npm run db:reset`.
DELETE FROM changes;
DELETE FROM memberships;
DELETE FROM groups;
DELETE FROM repos;

INSERT INTO repos (node_id, owner, name, private, archived, fork, description, language, topics, stars, pushed_at, html_url) VALUES
('R_demo_01','demo-user','dotfiles',0,0,0,'Shell, git and editor config','Shell','["dotfiles","zsh"]',12,'2026-12-12T18:04:00Z','https://github.com/demo-user/dotfiles'),
('R_demo_02','demo-user','homelab-ansible',1,0,0,'Playbooks for the home servers','YAML','["homelab","ansible"]',0,'2026-12-10T09:12:00Z','https://github.com/demo-user/homelab-ansible'),
('R_demo_03','demo-user','k8s-cluster',1,0,0,'Flux manifests for the home Kubernetes cluster','YAML','["homelab","kubernetes","flux"]',0,'2026-12-11T22:40:00Z','https://github.com/demo-user/k8s-cluster'),
('R_demo_04','demo-user','grafana-dashboards',1,0,0,'Dashboards exported from Grafana','JSON','["homelab","grafana"]',0,'2026-11-02T14:00:00Z','https://github.com/demo-user/grafana-dashboards'),
('R_demo_05','demo-user','personal-site',0,0,0,'Source for my personal website','Astro','["website"]',3,'2026-12-01T20:30:00Z','https://github.com/demo-user/personal-site'),
('R_demo_06','demo-user','blog-drafts',1,0,0,'Unpublished posts','Markdown','[]',0,'2026-10-19T08:00:00Z','https://github.com/demo-user/blog-drafts'),
('R_demo_07','demo-user','budget-cli',0,0,0,'Tiny CLI for tracking monthly spending','Rust','["cli","finance"]',41,'2026-09-07T12:00:00Z','https://github.com/demo-user/budget-cli'),
('R_demo_08','demo-user','music-tagger',0,0,0,'Bulk-edit audio file tags','Python','["music","cli"]',27,'2026-08-21T16:45:00Z','https://github.com/demo-user/music-tagger'),
('R_demo_09','demo-user','advent-of-code',0,0,0,'Puzzle solutions, one folder per year','Go','["puzzles"]',5,'2026-12-13T06:10:00Z','https://github.com/demo-user/advent-of-code'),
('R_demo_10','demo-user','old-jekyll-site',0,1,0,'Previous website, kept for reference','Ruby','["website"]',1,'2021-04-03T10:00:00Z','https://github.com/demo-user/old-jekyll-site'),
('R_demo_11','demo-user','interview-prep',1,0,0,'Notes and practice problems','TypeScript','[]',0,'2025-06-14T19:00:00Z','https://github.com/demo-user/interview-prep'),
('R_demo_12','demo-user','discord-bot',0,0,0,'Bot for a small community server','TypeScript','["discord","bot"]',9,'2026-11-28T03:22:00Z','https://github.com/demo-user/discord-bot'),
('R_demo_13','demo-user','vscode-theme',0,0,0,'A quiet dark theme for VS Code','JSON','["vscode","theme"]',88,'2026-07-30T11:11:00Z','https://github.com/demo-user/vscode-theme'),
('R_demo_14','demo-user','yt-dlp',0,0,1,'Fork with a one-line fix','Python','[]',0,'2026-03-02T09:00:00Z','https://github.com/demo-user/yt-dlp'),
('R_demo_15','demo-user','userscripts',0,0,0,'Small browser userscripts','JavaScript','["userscript"]',14,'2026-10-05T17:00:00Z','https://github.com/demo-user/userscripts'),
('R_demo_16','demo-user','scratch',1,0,0,'Throwaway experiments','TypeScript','[]',0,'2026-12-09T23:59:00Z','https://github.com/demo-user/scratch'),
('R_demo_17','acme-corp','api',1,0,0,'Acme public API','Go','["acme","backend"]',0,'2026-12-12T15:30:00Z','https://github.com/acme-corp/api'),
('R_demo_18','acme-corp','web',1,0,0,'Customer-facing web app','TypeScript','["acme","frontend"]',0,'2026-12-13T01:15:00Z','https://github.com/acme-corp/web'),
('R_demo_19','acme-corp','mobile',1,0,0,'iOS and Android app','Kotlin','["acme","mobile"]',0,'2026-12-08T10:00:00Z','https://github.com/acme-corp/mobile'),
('R_demo_20','acme-corp','infra',1,0,0,'Terraform for Acme environments','HCL','["acme","terraform"]',0,'2026-12-05T13:45:00Z','https://github.com/acme-corp/infra'),
('R_demo_21','acme-corp','legacy-portal',1,1,0,'Old customer portal, replaced by web','PHP','["acme"]',0,'2023-02-11T09:00:00Z','https://github.com/acme-corp/legacy-portal'),
('R_demo_22','globex','data-pipeline',1,0,0,'Nightly ETL jobs','Python','["globex","etl"]',0,'2026-11-30T04:00:00Z','https://github.com/globex/data-pipeline'),
('R_demo_23','globex','dashboard',1,0,0,'Internal metrics dashboard','TypeScript','["globex"]',0,'2026-11-21T18:20:00Z','https://github.com/globex/dashboard'),
('R_demo_24','work-org','handbook',1,0,0,'Team handbook','Markdown','["docs"]',0,'2026-12-02T12:00:00Z','https://github.com/work-org/handbook'),
('R_demo_25','work-org','deploy-scripts',1,0,0,'Shared deployment scripts','Shell','["ci"]',0,'2026-11-18T08:30:00Z','https://github.com/work-org/deploy-scripts'),
('R_demo_26','work-org','oncall-bot',1,0,0,'Slack bot for the on-call rotation','TypeScript','["bot","oncall"]',0,'2026-12-07T21:00:00Z','https://github.com/work-org/oncall-bot'),
('R_demo_27','work-org','design-tokens',1,0,0,'Colours, spacing and type scale','TypeScript','["design-system"]',0,'2026-10-28T15:00:00Z','https://github.com/work-org/design-tokens'),
('R_demo_28','oss-collective','markdown-lint',0,0,0,'Fast Markdown linter','Rust','["markdown","linter"]',1530,'2026-12-11T10:10:00Z','https://github.com/oss-collective/markdown-lint'),
('R_demo_29','oss-collective','tiny-router',0,0,0,'A 1 kB client-side router','TypeScript','["router","frontend"]',870,'2026-12-03T19:00:00Z','https://github.com/oss-collective/tiny-router'),
('R_demo_30','oss-collective','website',0,0,0,'Project website','Astro','["website"]',22,'2026-11-25T14:00:00Z','https://github.com/oss-collective/website'),
('R_demo_31','demo-user','irc-bridge',0,0,0,'Bridge between IRC and a web chat','Go','["irc","chat"]',33,'2026-06-01T07:00:00Z','https://github.com/demo-user/irc-bridge'),
('R_demo_32','demo-user','game-jam-2025',0,0,0,'48-hour game jam entry','GDScript','["godot","gamejam"]',6,'2025-10-26T23:00:00Z','https://github.com/demo-user/game-jam-2025');

INSERT INTO groups (id, parent_id, slug, name, description, icon, position) VALUES
(1, NULL, 'work', 'Work', 'Everything for the day job', '💼', 1),
(2, 1, 'clients', 'Clients', 'Client projects, one subgroup each', NULL, 1),
(3, 2, 'acme', 'Acme', NULL, NULL, 1),
(4, 2, 'globex', 'Globex', NULL, NULL, 2),
(5, 1, 'internal', 'Internal tools', NULL, NULL, 2),
(6, NULL, 'personal', 'Personal', NULL, '🏠', 2),
(7, 6, 'homelab', 'Homelab', 'Servers, cluster and monitoring at home', NULL, 1),
(8, 6, 'websites', 'Websites', NULL, NULL, 2),
(9, NULL, 'open-source', 'Open source', 'Projects I maintain or contribute to', '🌍', 3);

INSERT INTO memberships (group_id, repo_node_id, added_at) VALUES
(3,'R_demo_17','2026-12-01T00:00:00Z'),
(3,'R_demo_18','2026-12-01T00:00:00Z'),
(3,'R_demo_19','2026-12-01T00:00:00Z'),
(3,'R_demo_20','2026-12-01T00:00:00Z'),
(4,'R_demo_22','2026-12-01T00:00:00Z'),
(4,'R_demo_23','2026-12-01T00:00:00Z'),
(5,'R_demo_25','2026-12-01T00:00:00Z'),
(5,'R_demo_26','2026-12-01T00:00:00Z'),
(1,'R_demo_24','2026-12-01T00:00:00Z'),
(7,'R_demo_02','2026-12-01T00:00:00Z'),
(7,'R_demo_03','2026-12-01T00:00:00Z'),
(7,'R_demo_04','2026-12-01T00:00:00Z'),
(8,'R_demo_05','2026-12-01T00:00:00Z'),
(8,'R_demo_10','2026-12-01T00:00:00Z'),
(9,'R_demo_28','2026-12-01T00:00:00Z'),
(9,'R_demo_29','2026-12-01T00:00:00Z'),
(9,'R_demo_30','2026-12-01T00:00:00Z'),
(8,'R_demo_30','2026-12-01T00:00:00Z'),
(9,'R_demo_13','2026-12-01T00:00:00Z');
