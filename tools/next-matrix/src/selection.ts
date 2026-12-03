interface SelectableFixture {
  readonly name: string;
  readonly proofVersions?: readonly string[];
}

/** Dedicated, pinned proofs run only when explicitly requested, never in the supported-range matrix. */
export function selectFixtures<T extends SelectableFixture>(
  fixtures: readonly T[],
  only: string | undefined,
): readonly T[] {
  const selected = fixtures.filter((fixture) =>
    only === undefined ? fixture.proofVersions === undefined : fixture.name === only,
  );
  if (selected.length === 0) {
    const names = fixtures.map((fixture) => fixture.name).join(', ');
    throw new Error(`next-matrix: no fixture named "${only ?? ''}"; there are ${names}`);
  }
  return selected;
}

/** Reject an unsupported proof/version pair before any fixture installs or builds. */
export function checkFixtureVersions(
  fixtures: readonly SelectableFixture[],
  versions: readonly string[],
): void {
  for (const fixture of fixtures) {
    const { proofVersions } = fixture;
    if (proofVersions === undefined) continue;
    if (versions.some((version) => !proofVersions.includes(version))) {
      throw new Error(
        `next-matrix: ${fixture.name} is a dedicated proof for next@${proofVersions.join(', ')}; requested ${versions.join(', ')}`,
      );
    }
  }
}
