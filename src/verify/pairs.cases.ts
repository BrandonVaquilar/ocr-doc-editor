/**
 * Made-up note lines with the kinds of wrong readings OCR and the
 * handwriting model give: letters swapped for look-alikes, a real word for
 * another, words run together or split, short fluent junk, letter salad.
 * The true line is first. Used to measure how often the word-pair table
 * picks it (src/verify/pairs.test.ts).
 */
export const READING_CASES: readonly (readonly string[])[] = [
  ["Pay the phone bill", "Pay the phone bit", "Pag tho phono bill", "Pay he phone"],
  ["Buy milk and eggs", "Buy mile and eggs", "Bay milk and eqqs", "Buy milk an"],
  ["Call the dentist", "Call the dentlst", "Cell the dentist", "Call he dent is"],
  ["Pick up dry cleaning", "Pick up dry cleaving", "Pick up dry clean ing", "Plck up drg cleaning"],
  ["Email the landlord", "Email the landlard", "Ernail the landlord", "Email he land lord"],
  ["Water the plants", "Walter the plants", "Water the pants", "Woter tha plonts"],
  ["Renew my passport", "Renew my pass port", "Reinew my passpart", "Renew my pass"],
  ["Book a flight home", "Book a fight home", "Bock a flight hone", "Book a flight"],
  ["Return library books", "Return library boots", "Retum libary books", "Return lib rary books"],
  ["Schedule a haircut", "Schedule a hair cut", "Schedale a haircat", "Schedule a hairs"],
  ["Clean out the garage", "Clean out the garbage", "Clean cut the garage", "Clem out the gorage"],
  ["Make a grocery list", "Make a grocery lost", "Moke a grocrey list", "Make a grocer list"],
  ["Send the rent check", "Send the rent cheek", "Sand the rent check", "Send he rent chck"],
  ["Fix the kitchen sink", "Fix the kitchen sick", "Fix the kitchen sing", "Fix tho kitchen sink"],
  ["Take out the trash", "Take out the tras", "Toke out the trash", "Take cut the trash"],
  ["Order more printer ink", "Order more printer inn", "Order more painter ink", "Ordor more printer ink"],
  ["Ask Helen about Friday", "Ask helen about Friday", "Ask Helen about Fryday", "Ask Hel en abort Friday"],
  ["Meet Daniel for lunch", "Meet daniel for lunch", "Meet Daniel for bunch", "Meat Daniel far lunch"],
  ["Pick up Sarah's gift", "Pick up sarah's gift", "Pick up Sarah's gilt", "Pick up Sorah's gift"],
  ["Text Maria the address", "Text maria the address", "Text Maria the adress", "Test Maria the address"],
  ["Wash the car", "Wash the cat", "Wosh the car", "Wash he car"],
  ["Feed the dog", "Feed the dot", "Food the dog", "Feed tho dog"],
  ["Pay the electric bill", "Pay the electric bell", "Pay the eletric bill", "Pay the elec tric bill"],
  ["Write thank you cards", "Write thank you cords", "White thank you cards", "Write thank yo cards"],
  ["Charge my phone", "Change my phone", "Charge my phono", "Charge my"],
  ["Bring a jacket", "Bring a packet", "Brimg a jacket", "Bring a jack"],
  ["Finish the report", "Finish the resort", "Finsh the report", "Finish the rep ort"],
  ["Cancel the gym membership", "Cancel the gym member ship", "Cancel the gym membershop", "Cancal tha gym membership"],
  ["Look for a new apartment", "Look for a new appartment", "Lock for a new apartment", "Look far a new apart ment"],
  ["Get gas on the way home", "Get gas on the way hone", "Get gas an the way home", "Got gas on tho way home"],
  ["Buy a birthday present", "Buy a birthday parent", "Buy a birth day present", "Buy a birthday pres"],
  ["Call mom on Sunday", "Call mam on Sunday", "Call mom on Sanday", "Call mom an Sunday"],
  ["Clean the bathroom", "Clean the bath room", "Clean the bedroom", "Clean the bathrom"],
  ["Read two chapters", "Read two chapter", "Bead two chapters", "Read tow chapters"],
  ["Return the rental car", "Return the rental cat", "Return the dental car", "Retum the rental car"],
  ["Sign up for the class", "Sign up for the glass", "Sign up far the class", "Sign up for the clas"],
  ["Start the laundry", "Start the laudry", "Stort the laundry", "Start the land ry"],
  ["Fill out the form", "Fill out the farm", "Fill cut the form", "Fil out the form"],
  ["Make a doctor appointment", "Make a doctor appoint ment", "Make a dactor appointment", "Make a doctor apartment"],
  ["Plan the weekend trip", "Plan the weekend tip", "Plan the week end trip", "Plan the weckend trip"],
];
