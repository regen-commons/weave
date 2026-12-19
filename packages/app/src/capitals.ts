/** The eight forms of capital, with the glyphs and plain labels from DESIGN.md and VOICE.md. */
export interface Capital {
  readonly key:
    | "living"
    | "material"
    | "intellectual"
    | "experiential"
    | "social"
    | "financial"
    | "cultural"
    | "spiritual";
  readonly glyph: string;
  readonly title: string;
  readonly label: string;
  readonly description: string;
}

export const CAPITALS: readonly Capital[] = [
  {
    key: "living",
    title: "Living",
    glyph: "Li",
    label: "Land and living things",
    description: "Land, water, seeds, soil and the living systems they support.",
  },
  {
    key: "material",
    title: "Material",
    glyph: "Ma",
    label: "Tools and equipment",
    description: "Tools, materials, buildings, equipment and vehicles.",
  },
  {
    key: "intellectual",
    title: "Intellectual",
    glyph: "In",
    label: "Knowledge",
    description: "Research, data, methods and what people have recorded.",
  },
  {
    key: "experiential",
    title: "Experiential",
    glyph: "Ex",
    label: "Skills and know-how",
    description: "Practical skills learned through doing and shared through teaching.",
  },
  {
    key: "social",
    title: "Social",
    glyph: "So",
    label: "Relationships",
    description: "Trust, introductions, partners and people who can help.",
  },
  {
    key: "financial",
    title: "Financial",
    glyph: "Fi",
    label: "Money",
    description: "Grants, loans, donations and payment for the work.",
  },
  {
    key: "cultural",
    title: "Cultural",
    glyph: "Cu",
    label: "Culture and story",
    description: "Art, stories, music, language and shared cultural practices.",
  },
  {
    key: "spiritual",
    title: "Spiritual",
    glyph: "Sp",
    label: "Care and spirit",
    description: "Care, ritual, meaning and connection to place.",
  },
];

/**
 * A card's kinds of support on one line (DL-162), counted in letters of a tag's text, as no browser is asked to
 * measure: the smallest card holds about 31, a tile takes the room of 4.5 and a name two more than its letters.
 * Kinds are named while they fit beside every tile, then shown by tile, and past seven the rest are counted. A
 * kind shown without its name is still read out, and the card's details name every one.
 */
const LINE = 31, TILE = 4.5, NAME_EDGES = 2, MOST_TILES = 7;
export function kindsOnOneLine(capitals: readonly Capital[]): { shown: { capital: Capital; named: boolean }[]; rest: Capital[] } {
  const fits = capitals.length <= MOST_TILES ? capitals.length : MOST_TILES - 1;
  let room = LINE - TILE * fits;
  const shown = capitals.slice(0, fits).map((capital) => {
    const needs = capital.title.length + NAME_EDGES, named = room >= needs;
    // Once one name does not fit, later ones stay tiles too, so the names never skip a kind.
    room = named ? room - needs : 0;
    return { capital, named };
  });
  return { shown, rest: capitals.slice(fits) };
}
