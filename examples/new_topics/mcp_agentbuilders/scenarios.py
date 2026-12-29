from fake_claude import text, tool_use
# Happy path: search, open a checkout, then try to complete it.
buy = [
    tool_use("search_products", {"query": "data engineering book"}, id="toolu_s1"),
    tool_use("create_checkout", {"item_id": "book-de-1", "quantity": 1}, id="toolu_c1"),
    tool_use("complete_checkout", {"checkout_id": "cs_001"}, id="toolu_p1"),
    text("Order placed: Data Engineering Book, EUR 31.90, order ord_001."),
]
# Same conversation; the merchant raises the price after the person approved.
buy_refused = [buy[0], buy[1], buy[2],
    text("The merchant refused the payment because the total changed after you approved. Nothing was charged.")]
SCENARIOS = {"buy": buy, "buy_refused": buy_refused, "buy_denied": [buy[0], buy[1], buy[2],
    text("You did not approve the purchase, so no order was placed.")]}
