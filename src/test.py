from tools.tavily_tool import tavily_search
from tools.flight_tool import search_flights

# res = tavily_search("Best hotels in sri lanka")
# print(res)

res = search_flights("I am planning to go on a 9 days trip china to usa")
print(res)