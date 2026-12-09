from tools.tavily_tool import tavily_search
from tools.flight_tool import search_flights
from backend import run_travel_agent

# res = tavily_search("Best hotels in sri lanka")
# print(res)

# res = search_flights("I am planning to go on a 9 days trip to australia")
# print(res)

user_input = input("Enter travel request :")

response = run_travel_agent(
    user_input=user_input,
    thread_id="test_user"
)

print("\nFinal Response: \n")
print(response["answer"])