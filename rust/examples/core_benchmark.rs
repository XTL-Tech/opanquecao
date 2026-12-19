use opanquecao_core::{price_order, public_catalog, OrderLine};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{fs, hint::black_box, time::Instant};
#[derive(Deserialize)]
struct Input {
    catalog: Value,
    carts: Vec<Vec<OrderLine>>,
}
fn bench<F: Fn(usize) -> u64>(n: usize, f: F) -> (f64, u64) {
    let mut sink = 0u64;
    for i in 0..1500 {
        sink = sink.wrapping_add(black_box(f(black_box(i))));
    }
    let start = Instant::now();
    for i in 0..n {
        sink = sink.wrapping_add(black_box(f(black_box(i))));
    }
    (
        start.elapsed().as_nanos() as f64 / n as f64,
        black_box(sink),
    )
}
fn main() {
    let args: Vec<String> = std::env::args().collect();
    let input: Input = serde_json::from_str(&fs::read_to_string(&args[1]).unwrap()).unwrap();
    let n: usize = args[2].parse().unwrap();
    assert!((1..=100000).contains(&n));
    let outputs = json!({"catalog":public_catalog(&input.catalog).unwrap(),"carts":input.carts.iter().map(|x|price_order(&input.catalog,x).unwrap()).collect::<Vec<_>>()});
    let (c, cs) = bench(n, |_| {
        let output = black_box(public_catalog(black_box(&input.catalog)).unwrap());
        output["categorias"].as_array().unwrap().len() as u64
    });
    let (p, ps) = bench(n, |i| {
        let output = black_box(
            price_order(
                black_box(&input.catalog),
                black_box(&input.carts[i % input.carts.len()]),
            )
            .unwrap(),
        );
        output.iter().map(|x| x.cents * u64::from(x.quantity)).sum()
    });
    println!(
        "{}",
        json!({"outputs":outputs,"metrics":{"catalog":{"ns_per_op":c,"iterations":n},"price":{"ns_per_op":p,"iterations":n}},"sink":cs.wrapping_add(ps)})
    );
}
