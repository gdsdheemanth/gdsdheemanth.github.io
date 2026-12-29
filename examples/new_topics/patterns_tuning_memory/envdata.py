import sqlite3
ROWS = [(1,"EMEA",120.0,"paid"),(2,"EMEA",80.0,"paid"),(3,"EMEA",40.0,"refunded"),(4,"APAC",200.0,"paid"),(5,"EMEA",340.0,"paid"),
        (6,"APAC",60.0,"paid"),(7,"EMEA",25.0,"cancelled"),(8,"AMER",90.0,"paid")]
TASK = {"id": "t1", "question": "What is the total amount of paid orders in EMEA?", "truth_sql": "SELECT SUM(amount) FROM orders WHERE region='EMEA' AND status='paid'"}
def make_db():
    db = sqlite3.connect(":memory:")
    db.execute("CREATE TABLE orders(id INTEGER, region TEXT, amount REAL, status TEXT)"); db.executemany("INSERT INTO orders VALUES (?,?,?,?)", ROWS)
    return db
