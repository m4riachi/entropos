/**
 * A storage location as the server sends it: `label` reads "Entrepôt 3" or
 * "ABRI 1", `code` is the short form for badges ("E3", "ABRI 1").
 */
export type EntrepotOption = { value: number; label: string; code: string }
