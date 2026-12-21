import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const CONFIG_PATH = path.join(__dirname, "config.json");
const DATA_DIR = path.join(__dirname, "data");
const OUTPUT_PATH = path.join(DATA_DIR, "github.json");

const GRAPHQL_ENDPOINT = "https://api.github.com/graphql";

const USER_QUERY = `
query ($login: String!, $cursor: String) {
  user(login: $login) {
    login
    followers {
      totalCount
    }
    repositories(
      first: 100
      ownerAffiliations: OWNER
      privacy: PUBLIC
      isFork: false
      after: $cursor
      orderBy: { field: PUSHED_AT, direction: DESC }
    ) {
      totalCount
      pageInfo {
        hasNextPage
        endCursor
      }
      nodes {
        name
        stargazerCount
        languages(first: 10, orderBy: { field: SIZE, direction: DESC }) {
          edges {
            size
            node {
              name
              color
            }
          }
        }
      }
    }
    allPublicRepos: repositories(ownerAffiliations: OWNER, privacy: PUBLIC) {
      totalCount
    }
    pullRequests {
      totalCount
    }
    issues {
      totalCount
    }
    contributionsCollection {
      totalCommitContributions
      restrictedContributionsCount
      totalPullRequestContributions
      totalIssueContributions
      contributionCalendar {
        totalContributions
        weeks {
          contributionDays {
            date
            contributionCount
            contributionLevel
          }
        }
      }
    }
  }
}
`;

async function graphqlRequest(token, query, variables) {
  const res = await fetch(GRAPHQL_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      "User-Agent": "phanquocloc-profile-cards",
    },
    body: JSON.stringify({ query, variables }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`GitHub GraphQL API error (${res.status}): ${body}`);
  }

  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(
      `GitHub GraphQL errors: ${json.errors.map((e) => e.message).join("; ")}`
    );
  }
  return json.data;
}

async function main() {
  const token = process.env.GITHUB_TOKEN?.trim();
  if (!token) {
    console.log(
      "GITHUB_TOKEN is not set — skipping GitHub API fetch. Renderer will use sample data if profile/data/github.json is absent."
    );
    process.exit(0);
  }

  const config = JSON.parse(await fs.readFile(CONFIG_PATH, "utf8"));
  const username = config.username;
  if (!username) {
    throw new Error("Missing `username` in profile/config.json");
  }

  let cursor = null;
  let hasNextPage = true;
  let stars = 0;
  const languageMap = new Map();
  let summary = null;

  while (hasNextPage) {
    const data = await graphqlRequest(token, USER_QUERY, {
      login: username,
      cursor,
    });
    const user = data?.user;
    if (!user) {
      throw new Error(`GitHub user "${username}" not found.`);
    }

    if (!summary) {
      const cc = user.contributionsCollection;
      summary = {
        username: user.login,
        fetchedAt: new Date().toISOString(),
        followers: user.followers.totalCount,
        repos: user.allPublicRepos.totalCount,
        commits:
          (cc.totalCommitContributions || 0) +
          (cc.restrictedContributionsCount || 0),
        prs: user.pullRequests.totalCount,
        issues: user.issues.totalCount,
        calendar: {
          totalContributions: cc.contributionCalendar.totalContributions,
          weeks: cc.contributionCalendar.weeks.map((w) => ({
            days: w.contributionDays.map((d) => ({
              date: d.date,
              count: d.contributionCount,
              level: d.contributionLevel,
            })),
          })),
        },
      };
    }

    for (const repo of user.repositories.nodes || []) {
      stars += repo.stargazerCount || 0;
      for (const edge of repo.languages?.edges || []) {
        const name = edge.node.name;
        const prev = languageMap.get(name) || {
          name,
          color: edge.node.color || "#E1141A",
          size: 0,
        };
        prev.size += edge.size || 0;
        languageMap.set(name, prev);
      }
    }

    hasNextPage = Boolean(user.repositories.pageInfo?.hasNextPage);
    cursor = user.repositories.pageInfo?.endCursor || null;
  }

  const languages = [...languageMap.values()].sort((a, b) => b.size - a.size);

  const payload = {
    ...summary,
    stars,
    languages,
  };

  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(OUTPUT_PATH, JSON.stringify(payload, null, 2) + "\n", "utf8");
  console.log(
    `Saved GitHub data for @${username} to ${path.relative(ROOT, OUTPUT_PATH)} (${payload.calendar.totalContributions} contributions, ${payload.repos} repos, ${payload.stars} stars).`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
