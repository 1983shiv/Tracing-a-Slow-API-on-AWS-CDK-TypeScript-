#!/usr/bin/env bash

API="https://bkjx2mnyac.execute-api.ap-south-1.amazonaws.com/dev"

for i in 1 2 3 4 5 6 7 8 9 10; do
  ID=$(curl -s -X POST "$API/orders" | python -c "import sys,json; print(json.load(sys.stdin)['orderId'])")
  curl -s -o /dev/null -w "DELETE %{http_code} in %{time_total}s\n" -X DELETE "$API/orders/$ID"
done

# One failed business request
curl -i -X DELETE "$API/orders/does-not-exist"