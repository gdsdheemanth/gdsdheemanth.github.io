DOCS = {
 "Acme Corp Q2 2025 report": ["Revenue grew by 3% over the previous quarter to 314 million euros.",
     "The company expects the data platform migration to finish in the third quarter.",
     "Headcount in the platform team rose from 40 to 46.", "Late payment files delayed reporting twice."],
 "Borealis Ltd Q2 2025 report": ["Revenue fell by 2% over the previous quarter to 120 million euros.",
     "The company expects the data platform migration to finish in the first quarter of next year.",
     "Headcount in the platform team stayed at 12.", "Late payment files were not an issue."],
 "Acme Corp Q1 2025 report": ["Revenue grew by 1% over the previous quarter to 305 million euros.",
     "The company started the data platform migration.",
     "Headcount in the platform team rose from 38 to 40.", "Late payment files delayed reporting once."],
}
# (query, index of the one relevant chunk in document order)
QUERIES = [("How much did Acme's revenue grow in Q2 2025?", 0), ("When will Borealis finish the platform migration?", 5),
           ("Acme platform team headcount in Q1", 10), ("Did Borealis have trouble with late payment files in Q2?", 7),
           ("What was Acme revenue in the first quarter?", 8), ("Borealis headcount platform team", 6),
           ("When did Acme start moving its data platform?", 9), ("How many times did late files hurt Acme reporting in Q2 2025?", 3)]
# what a model wrote for each query (scripted for this run; see the text)
REWRITE = ["Acme Corp Q2 2025 revenue growth", "Borealis Ltd Q2 2025 data platform migration finish", "Acme Corp Q1 2025 platform team headcount",
           "Borealis Ltd Q2 2025 late payment files", "Acme Corp Q1 2025 revenue", "Borealis Ltd Q2 2025 platform team headcount",
           "Acme Corp Q1 2025 started data platform migration", "Acme Corp Q2 2025 late payment files delayed reporting"]
HYDE = ["Acme Corp reported that revenue grew by about 5% in the second quarter of 2025 to roughly 300 million euros.",
        "Borealis Ltd expects the data platform migration to be completed in the second half of the year.",
        "In the first quarter of 2025 the Acme Corp platform team had 35 engineers, headcount rose slightly.",
        "Borealis Ltd said late payment files caused no major problems for reporting in the second quarter.",
        "Acme Corp revenue in the first quarter of 2025 was about 300 million euros, up from the previous quarter.",
        "The Borealis Ltd platform team has about 10 engineers, headcount is flat.",
        "Acme Corp began the migration of its data platform in the first quarter of 2025.",
        "Late payment files delayed reporting at Acme Corp a few times in the second quarter of 2025."]
