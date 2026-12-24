import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { useMutation, useQuery } from "urql";

import { ApiTokensSection } from "./ApiTokensSection";

vi.mock("urql", async (importOriginal) => {
  const actual = await importOriginal<typeof import("urql")>();
  return { ...actual, useMutation: vi.fn(), useQuery: vi.fn() };
});

const activeToken = {
  id: "token-1",
  name: "Claude Desktop",
  scope: "READ_ONLY",
  campaignIds: [],
  expiresAt: null,
  isExpired: false,
  lastUsedAt: null,
  revokedAt: null,
  createdAt: "2026-01-01T00:00:00.000Z",
};

const campaigns = [
  { id: "campaign-1", name: "Harrow" },
  { id: "campaign-2", name: "Saltmouth" },
];

function mockQueries(tokens: unknown[] = [], truncated = false) {
  const refetch = vi.fn();

  vi.mocked(useQuery).mockImplementation((args) => {
    const name = (
      args.query as unknown as { definitions: { name?: { value: string } }[] }
    ).definitions[0]?.name?.value;

    return [
      {
        data:
          name === "Campaigns"
            ? { campaigns }
            : { myApiTokens: { tokens, truncated } },
        fetching: false,
        stale: false,
      } as never,
      refetch as never,
    ];
  });

  return refetch;
}

/**
 * Both mutations come through the same mocked useMutation, so they're told
 * apart by the document's operation name rather than call order.
 */
function mockMutations(createResult: unknown = { data: undefined }) {
  const createToken = vi.fn().mockResolvedValue(createResult);
  const revokeToken = vi.fn().mockResolvedValue({ data: true });
  const revokeClientTokens = vi.fn().mockResolvedValue({ data: 2 });
  const revokeAllTokens = vi.fn().mockResolvedValue({ data: 2 });
  const byName: Record<string, unknown> = {
    CreateApiToken: createToken,
    RevokeApiTokensForClient: revokeClientTokens,
    RevokeAllApiTokens: revokeAllTokens,
  };

  vi.mocked(useMutation).mockImplementation((document) => {
    const name = (
      document as unknown as { definitions: { name?: { value: string } }[] }
    ).definitions[0]?.name?.value;

    return [
      { fetching: false, stale: false } as never,
      ((name && byName[name]) ?? revokeToken) as never,
    ];
  });

  return { createToken, revokeToken, revokeClientTokens, revokeAllTokens };
}

describe("ApiTokensSection", () => {
  it("defaults new tokens to read-only", () => {
    mockQueries();
    mockMutations();
    render(<ApiTokensSection />);

    // Enabling writes should be a deliberate act, not the path of least
    // resistance.
    expect(screen.getByLabelText("Access")).toHaveValue("READ_ONLY");
  });

  it("creates an unrestricted, non-expiring token from the bare form", async () => {
    mockQueries();
    const { createToken } = mockMutations();
    const user = userEvent.setup();
    render(<ApiTokensSection />);

    await user.type(screen.getByLabelText("Name"), "Laptop");

    await user.type(
      screen.getByLabelText("Confirm with your password"),
      "hunter2-correct",
    );
    await user.click(screen.getByRole("button", { name: "Create token" }));

    expect(createToken).toHaveBeenCalledWith({
      input: {
        name: "Laptop",
        scope: "READ_ONLY",
        campaignIds: [],
        expiresAt: null,
        currentPassword: "hunter2-correct",
      },
    });
  });

  it("does not create a token without the current password", async () => {
    mockQueries();
    const { createToken } = mockMutations();
    const user = userEvent.setup();
    render(<ApiTokensSection />);

    await user.type(screen.getByLabelText("Name"), "Laptop");
    await user.click(screen.getByRole("button", { name: "Create token" }));

    // A session alone must not be enough to mint a credential that outlives
    // a password change.
    expect(createToken).not.toHaveBeenCalled();
  });

  it("sends only the ticked campaigns when the restriction is on", async () => {
    mockQueries();
    const { createToken } = mockMutations();
    const user = userEvent.setup();
    render(<ApiTokensSection />);

    await user.type(screen.getByLabelText("Name"), "Harrow only");

    await user.type(
      screen.getByLabelText("Confirm with your password"),
      "hunter2-correct",
    );
    await user.click(screen.getByLabelText("Limit to specific campaigns"));
    await user.click(screen.getByLabelText("Harrow"));
    await user.click(screen.getByRole("button", { name: "Create token" }));

    expect(createToken).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ campaignIds: ["campaign-1"] }),
      }),
    );
  });

  it("refuses to create a token when the limit is on but no campaign is ticked", async () => {
    mockQueries();
    const { createToken } = mockMutations();
    const user = userEvent.setup();
    render(<ApiTokensSection />);

    await user.type(screen.getByLabelText("Name"), "Meant to be limited");

    await user.type(
      screen.getByLabelText("Confirm with your password"),
      "hunter2-correct",
    );
    await user.click(screen.getByLabelText("Limit to specific campaigns"));
    await user.click(screen.getByRole("button", { name: "Create token" }));

    // An empty list means unrestricted to the server; sending it would mint a
    // token that reaches every campaign.
    expect(createToken).not.toHaveBeenCalled();
    expect(
      screen.getByText(/choose at least one campaign/i),
    ).toBeInTheDocument();
  });

  it("does not send a campaign selection the user has since unticked", async () => {
    mockQueries();
    const { createToken } = mockMutations();
    const user = userEvent.setup();
    render(<ApiTokensSection />);

    await user.type(screen.getByLabelText("Name"), "Changed my mind");

    await user.type(
      screen.getByLabelText("Confirm with your password"),
      "hunter2-correct",
    );
    await user.click(screen.getByLabelText("Limit to specific campaigns"));
    await user.click(screen.getByLabelText("Harrow"));
    // Turning the restriction back off must not leave the earlier tick
    // silently applied to the created token.
    await user.click(screen.getByLabelText("Limit to specific campaigns"));
    await user.click(screen.getByRole("button", { name: "Create token" }));

    expect(createToken).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({ campaignIds: [] }),
      }),
    );
  });

  it("widens a chosen expiry date to the end of that day, in local time", async () => {
    mockQueries();
    const { createToken } = mockMutations();
    const user = userEvent.setup();
    render(<ApiTokensSection />);

    await user.type(screen.getByLabelText("Name"), "Expiring");

    await user.type(
      screen.getByLabelText("Confirm with your password"),
      "hunter2-correct",
    );
    await user.type(screen.getByLabelText("Expires"), "2026-12-31");
    await user.click(screen.getByRole("button", { name: "Create token" }));

    // Midnight would mean a token dated today had already expired, and the
    // end of the *UTC* day would have passed by evening west of Greenwich.
    expect(createToken).toHaveBeenCalledWith(
      expect.objectContaining({
        input: expect.objectContaining({
          expiresAt: new Date("2026-12-31T23:59:59.999").toISOString(),
        }),
      }),
    );
  });

  it("shows the plaintext once, with a warning that it will not be shown again", async () => {
    mockQueries();
    mockMutations({
      data: { createApiToken: { token: "sfp_secret", apiToken: activeToken } },
    });
    const user = userEvent.setup();
    render(<ApiTokensSection />);

    await user.type(screen.getByLabelText("Name"), "Laptop");

    await user.type(
      screen.getByLabelText("Confirm with your password"),
      "hunter2-correct",
    );
    await user.click(screen.getByRole("button", { name: "Create token" }));

    expect(await screen.findByText("sfp_secret")).toBeInTheDocument();
    expect(screen.getByText(/won’t be shown again/)).toBeInTheDocument();
  });

  it("surfaces a create failure instead of pretending a token was issued", async () => {
    mockQueries();
    mockMutations({
      error: { graphQLErrors: [{ message: "Too many attempts." }] },
    });
    const user = userEvent.setup();
    render(<ApiTokensSection />);

    await user.type(screen.getByLabelText("Name"), "Laptop");

    await user.type(
      screen.getByLabelText("Confirm with your password"),
      "hunter2-correct",
    );
    await user.click(screen.getByRole("button", { name: "Create token" }));

    expect(await screen.findByText("Too many attempts.")).toBeInTheDocument();
    expect(screen.queryByText(/won’t be shown again/)).not.toBeInTheDocument();
  });

  it("revokes an active token", async () => {
    mockQueries([activeToken]);
    const { revokeToken } = mockMutations();
    const user = userEvent.setup();
    render(<ApiTokensSection />);

    await user.click(screen.getByRole("button", { name: "Revoke" }));
    expect(revokeToken).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Confirm revoke" }));

    expect(revokeToken).toHaveBeenCalledWith({ id: "token-1" });
  });

  it("can back out of revoking", async () => {
    mockQueries([activeToken]);
    const { revokeToken } = mockMutations();
    const user = userEvent.setup();
    render(<ApiTokensSection />);

    await user.click(screen.getByRole("button", { name: "Revoke" }));
    await user.click(screen.getByRole("button", { name: "Keep" }));

    expect(revokeToken).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Revoke" })).toBeInTheDocument();
  });

  it("offers no Revoke for an already-revoked token", () => {
    mockQueries([{ ...activeToken, revokedAt: "2026-02-01T00:00:00.000Z" }]);
    mockMutations();
    render(<ApiTokensSection />);

    expect(screen.getByText("Revoked")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Revoke" }),
    ).not.toBeInTheDocument();
  });

  it("distinguishes an expired token from a revoked one", () => {
    // Both are dead, but only "expired" tells the owner to mint a
    // replacement rather than go looking for who revoked it.
    mockQueries([{ ...activeToken, isExpired: true }]);
    mockMutations();
    render(<ApiTokensSection />);

    expect(screen.getByText("Expired")).toBeInTheDocument();
  });

  // One OAuth client approved on several devices holds one token per
  // approval; the owner can burn them together.
  it("revokes every token of one app after a confirm", async () => {
    mockQueries([
      { ...activeToken, id: "t1", clientId: "client-1", name: "Claude" },
      { ...activeToken, id: "t2", clientId: "client-1", name: "Claude" },
    ]);
    const { revokeClientTokens } = mockMutations();
    const user = userEvent.setup();
    render(<ApiTokensSection />);

    // Offered once per app, not on every one of its rows.
    await user.click(
      screen.getByRole("button", { name: "Revoke all from this app" }),
    );
    expect(revokeClientTokens).not.toHaveBeenCalled();
    await user.click(
      screen.getByRole("button", { name: "Confirm: Revoke all from this app" }),
    );

    expect(revokeClientTokens).toHaveBeenCalledWith({ clientId: "client-1" });
  });

  it("says when the list is partial and still offers revoke-all", async () => {
    mockQueries([activeToken], true);
    const { revokeAllTokens } = mockMutations();
    const user = userEvent.setup();
    render(<ApiTokensSection />);

    expect(screen.getByText(/You have more than that/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Revoke all tokens" }));
    await user.click(
      screen.getByRole("button", { name: "Confirm: Revoke all tokens" }),
    );

    expect(revokeAllTokens).toHaveBeenCalledWith({});
  });
});
