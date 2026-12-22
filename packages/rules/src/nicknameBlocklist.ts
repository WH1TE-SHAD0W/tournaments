/**
 * REG-008 item 12: offensive words a nickname may not hold, folded (lower case, no diacritics). A plain list: add a
 * line to refuse another word. Only whole words match, so the common inflected forms are listed. Left out on purpose:
 * words that are also ordinary Slovak names or words once folded (Cigán, Šlapka, štetka, Pico). Never log a match or this list.
 */
export const NICKNAME_BLOCKLIST: ReadonlySet<string> = new Set([
  'kokot', 'kokoti', 'kokota', 'kokotko', 'kokotar', 'kokotina', 'kkt',
  'pica', 'pice', 'pici', 'picu', 'picus', 'picovina', 'pca',
  'kurva', 'kurvy', 'kurvo', 'kurvu', 'kurvicka', 'skurveny', 'skurvena', 'skurvenec', 'skurvysyn',
  'jebat', 'jebem', 'jebe', 'jebo', 'jebko', 'jebnuty', 'jebnuta', 'jeban', 'jebany', 'jebana', 'vyjebany', 'vyjebana', 'dojebany', 'zajebany',
  'mrdat', 'mrdka', 'mrdnuty', 'zmrd', 'zmrdi',
  'chuj', 'chuji', 'kunda', 'cecky', 'penis', 'vagina', 'suka', 'curak', 'hajzel',
  'hovno', 'hovna', 'hovnak', 'sracka', 'sracky', 'srac', 'sraci', 'posrany', 'posrana', 'zasran', 'zasrany',
  'debil', 'debili', 'debilko', 'debilna', 'idiot', 'idioti', 'idiotka', 'kreten', 'kreteni', 'retard', 'dement',
  'buzerant', 'buzeranti', 'buzik', 'buzna', 'teplos', 'teplosi',
  'neger', 'negri', 'negr', 'hitler', 'nacista', 'nazi', 'pedofil',
  'fuck', 'fucker', 'fucking', 'motherfucker', 'shit', 'bullshit', 'bitch', 'cunt', 'asshole', 'whore', 'nigger', 'nigga', 'faggot',
]);
